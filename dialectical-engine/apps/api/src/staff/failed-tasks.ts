import type { FastifyReply, FastifyRequest } from "fastify";
import * as contract from "@debateai/contract";
import type { PostgresFailedTasksStaffRepository } from "@debateai/db";
import type { StaffAccessApplication, StaffAuthentication } from "./access.js";
import type { StaffAlertIntentProducer } from "./alerts.js";
import { endFailedTask, failedTasksPageOf, heldSetupMailKeys, reopenAllWithCode, reopenFailedTask, type FailedTaskReopenPorts } from "../failed-tasks.js";

/**
 * FAILED DEBATES AND DIGS, over HTTP (migration 0257). The AI problems tab's group "Debates and digs that did not finish": every debate
 * and dig that stopped on our side in the last 1, 7 or 30 days, and every one still waiting for a Reopen or for room, with its failures,
 * its state and the support email's; ids, codes, positions and times only, never the account, the question, a page or a reply.
 *
 * Who may read, and who may press Reopen: the Owner, or a member the Owner gave "may read AI work" (0235) while the server offers the
 * reading, as the tab's other reads; the database's door decides, before anything is done and again at the end. A press waits for the
 * team tools as every press does: each press that re-opened a debate or left it waiting for room is in the staff audit trail (0085's
 * change event, GRANT, whose actor is the staff member who pressed, reason SECURITY_RESPONSE, reference "failed-run-reopen:<run>"),
 * with the independent alert. "Reopen all with this code" presses each debate waiting with that code, at most 20, each its own press.
 * Migration 0261: "End: cannot be continued", by the same people with the same unlock, one reason from a fixed list; each press that
 * ended a debate is in the staff audit trail the same way, with the reference "failed-run-end:<run>".
 * Migration 0268: the list's read also carries the AI turns skipped in the same days, through their own door under the same rule; they
 * offer no press.
 */
export class FailedTasksHttpError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
export interface FailedTasksStaffService {
  repository: Pick<PostgresFailedTasksStaffRepository, "readList" | "readSkippedTurns" | "readReopenFacts" | "reopen" | "end">
    & Partial<Pick<PostgresFailedTasksStaffRepository, "readSetupMailHeld">>;
  /** The server's setting IMPROVE_READING_OFFERED. */
  readingOffered: boolean;
  /** The room, the hand-over and the wake a press uses, as the person's Continue does. */
  reopen: Omit<FailedTaskReopenPorts, "repository">;
}

type Route = (method: "GET" | "POST" | "DELETE", path: string, handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => void;
function parsed<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new FailedTasksHttpError(422, "STAFF_INPUT_INVALID");
  return result.data;
}
const UNAVAILABLE = () => new FailedTasksHttpError(503, "STAFF_UNAVAILABLE");

export function registerFailedTaskRoutes(route: Route, service: () => FailedTasksStaffService | undefined, access: () => StaffAccessApplication,
  intents: () => Pick<StaffAlertIntentProducer, "mutation">, auth: (request: FastifyRequest) => StaffAuthentication, unlocked: () => Promise<boolean>): void {
  const present = (): FailedTasksStaffService => {
    const value = service();
    if (value === undefined) throw new FailedTasksHttpError(404, "NOT_FOUND");
    return value;
  };
  /** The independent alert of one press, naming the staff member who pressed: never the Owner in a member's place. */
  const alertOf = (authentication: StaffAuthentication, runId: string, operationId: string, press: "reopen" | "end" = "reopen") => intents().mutation({
    event: "GRANT", operationId, keyUserId: authentication.context.userId, actorStaffId: authentication.context.staffId,
    subjectStaffId: authentication.context.staffId, reason: { code: "SECURITY_RESPONSE", ticketRef: `failed-run-${press}:${runId.toLowerCase()}` } });
  route("GET", "/v1/admin/failed-tasks", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const query = parsed(contract.FailedTasksQuerySchema, request.query ?? {});
    // A current staff session; whether it is the Owner's or a reader's is the database's door's to say.
    const authentication = auth(request);
    await access().assertCurrent(authentication);
    const value = present();
    let page: contract.FailedTasksPage;
    try {
      const tokenHash = authentication.baseSession.tokenHash;
      const list = await value.repository.readList(authentication.context, tokenHash, query.days, value.readingOffered);
      // 0267: which set-up failures the day's email share holds back; a read that fails shows them as plainly waiting.
      const held = await value.repository.readSetupMailHeld?.(authentication.context, tokenHash, value.readingOffered)
        .catch(() => []) ?? [];
      // 0268: the AI turns skipped in the same days, through their own door under the same rule.
      page = failedTasksPageOf(list, heldSetupMailKeys(held),
        await value.repository.readSkippedTurns(authentication.context, tokenHash, query.days, value.readingOffered));
    } catch (error) {
      // A read the database stopped at its time limit is the server's fault; every other failure stays the staff routes' own to name.
      if ((error as { code?: unknown } | null)?.code === "57014") throw UNAVAILABLE();
      throw error;
    }
    const checked = contract.FailedTasksPageSchema.safeParse(page);
    if (!checked.success) throw UNAVAILABLE();
    return checked.data;
  });
  route("POST", "/v1/admin/failed-tasks/:run/reopen", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const { run } = parsed(contract.FailedTaskReopenParamsSchema, request.params);
    const input = parsed(contract.FailedTaskReopenRequestSchema, request.body);
    const authentication = auth(request);
    await access().assertCurrent(authentication);
    const value = present();
    if (!await unlocked()) throw new FailedTasksHttpError(503, "STAFF_ALERT_UNAVAILABLE");
    const pressed = await reopenFailedTask({ context: authentication.context, tokenHash: authentication.baseSession.tokenHash, runId: run,
      operationId: input.operation_id, offered: value.readingOffered, now: new Date(), alert: () => alertOf(authentication, run, input.operation_id) },
    { repository: value.repository, ...value.reopen });
    return contract.FailedTaskReopenResponseSchema.parse(pressed);
  });
  route("POST", "/v1/admin/failed-tasks/reopen-code", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const input = parsed(contract.FailedTaskReopenCodeRequestSchema, request.body);
    const authentication = auth(request);
    await access().assertCurrent(authentication);
    const value = present();
    if (!await unlocked()) throw new FailedTasksHttpError(503, "STAFF_ALERT_UNAVAILABLE");
    const results = await reopenAllWithCode({ context: authentication.context, tokenHash: authentication.baseSession.tokenHash, code: input.code,
      offered: value.readingOffered, now: new Date(), alert: (runId, operationId) => alertOf(authentication, runId, operationId) },
    { repository: value.repository, ...value.reopen });
    return contract.FailedTaskReopenCodeResponseSchema.parse({ results });
  });
  route("POST", "/v1/admin/failed-tasks/:run/end", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const { run } = parsed(contract.FailedTaskReopenParamsSchema, request.params);
    const input = parsed(contract.FailedTaskEndRequestSchema, request.body);
    const authentication = auth(request);
    await access().assertCurrent(authentication);
    const value = present();
    if (!await unlocked()) throw new FailedTasksHttpError(503, "STAFF_ALERT_UNAVAILABLE");
    const done = await endFailedTask({ context: authentication.context, tokenHash: authentication.baseSession.tokenHash, runId: run,
      operationId: input.operation_id, offered: value.readingOffered, reason: input.reason,
      alert: () => alertOf(authentication, run, input.operation_id, "end") },
    { repository: value.repository });
    return contract.FailedTaskEndResponseSchema.parse(done);
  });
}
