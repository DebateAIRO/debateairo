import { randomUUID } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import * as contract from "@debateai/contract";
import type { PostgresFailedDigStepsRepository } from "@debateai/db";
import type { StaffAccessApplication, StaffAuthentication } from "./access.js";
import type { StaffAlertIntentProducer } from "./alerts.js";

/**
 * A PUBLIC DIG'S LAST STEP, ANOTHER TRY, over HTTP (migration 0196). The Team page's "Failed steps": the steps of public digs that
 * ended in a failure or stand still, with which AI wrote, which checked and which failed, the failure code, the last failed calls as the
 * ledger keeps them and what the dig was charged; ids, codes, models and times only, never the person's words. "Try again" opens the
 * next attempt (at most the third) with today's order of AIs; "Try again with…" names a writer and/or a checker from the dig's panel (the
 * runner keeps the configured ones when a choice does not resolve, or names one company for both).
 *
 * Only the Owner: every route asks TEAM_GRANT and the owner designation before it reads anything, and the database asks TEAM_GRANT again.
 * A try changes what a person is charged for, so it waits for the team tools, as an addition to the buyers' list does, and each one is in
 * the staff audit trail: the existing event of a change under TEAM_GRANT (GRANT), the reason SECURITY_RESPONSE and the reference
 * "dig-retry:<attempt>", with the independent alert; the attempt's own row names the Owner and the operation.
 */
export class FailedStepsHttpError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
export interface FailedStepsStaffService {
  repository: Pick<PostgresFailedDigStepsRepository, "readList" | "retry">;
}

type Route = (method: "GET" | "POST" | "DELETE", path: string, handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => void;
function parsed<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new FailedStepsHttpError(422, "STAFF_INPUT_INVALID");
  return result.data;
}
const REFUSED = () => new FailedStepsHttpError(403, "STAFF_REQUEST_REFUSED");

/** Which attempt a dig's last step needs: its contribution and check when no check could run, else the climb above it and the main answer. */
export function retryStepOf(step: contract.FailedDigStep): "CONTRIBUTION" | "CLIMB" | "REWRITE" | null {
  // 0197: a private dig's rewrite that ended FAILED (listed as UNAVAILABLE) is the one step tried again for it.
  if (step.private === true) return step.outcome === "UNAVAILABLE" ? "REWRITE" : null;
  if (step.outcome === "UNAVAILABLE") return "CONTRIBUTION";
  if (step.outcome === "ALLOWED" && (step.levels.some((level) => level.step > 0 && level.outcome === "FAILED") || step.answers.some((answer) => answer.outcome === "FAILED"))) return "CLIMB";
  return null;
}

/**
 * 0249: a turn of a version a dig's owner sent after a refusal is attempt 102 + 3 x (round - 2) + try (migration 0249): the page shows it as
 * its round and its try in that round (1 to 3). Every other turn is as 0196 numbers it.
 */
export function withRoundTurns<T extends Readonly<{ levels: readonly Readonly<{ attempt: number }>[] }>>(step: T): T {
  return { ...step, levels: step.levels.map((level) => level.attempt < 102 ? level
    : { ...level, round: 2 + Math.floor((level.attempt - 102) / 3), attempt: 1 + ((level.attempt - 102) % 3) }) };
}

export function registerFailedStepRoutes(route: Route, service: () => FailedStepsStaffService | undefined, access: () => StaffAccessApplication,
  intents: () => Pick<StaffAlertIntentProducer, "mutation">, auth: (request: FastifyRequest) => StaffAuthentication, unlocked: () => Promise<boolean>): void {
  /** The Owner and nobody else, before anything is read. */
  async function owner(request: FastifyRequest): Promise<StaffAuthentication> {
    const authentication = auth(request);
    await access().requireCapability(authentication, "TEAM_GRANT");
    if (authentication.context.designation !== "OWNER") throw REFUSED();
    return authentication;
  }
  const present = (): FailedStepsStaffService => {
    const value = service();
    if (value === undefined) throw new FailedStepsHttpError(404, "NOT_FOUND");
    return value;
  };
  route("GET", "/v1/admin/failed-steps", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const authentication = await owner(request);
    // 0197: the public and the private lists come side by side; one list, newest first.
    const at = (step: Readonly<{ contributed_at: string; checked_at: string | null }>) => Math.max(Date.parse(step.contributed_at), Date.parse(step.checked_at ?? step.contributed_at));
    const read = [...await present().repository.readList(authentication.context, authentication.baseSession.tokenHash)].sort((one, other) => at(other) - at(one));
    // Each step is shown on its own: one the page cannot read is left out (and counted in the log), never the whole list.
    const steps = read.map(withRoundTurns).flatMap((step) => {
      const parsedStep = contract.FailedDigStepSchema.safeParse(step);
      if (!parsedStep.success) console.error(JSON.stringify({ event: "api.staff.failed_step_unreadable", issues: parsedStep.error.issues.length }));
      return parsedStep.success ? [parsedStep.data] : [];
    });
    const page = contract.FailedDigStepsPageSchema.safeParse({ steps });
    if (!page.success) throw new FailedStepsHttpError(503, "STAFF_UNAVAILABLE");
    return page.data;
  });
  route("POST", "/v1/admin/failed-steps/:dig/retry", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const { dig } = parsed(contract.DigRetryParamsSchema, request.params);
    const input = parsed(contract.DigRetryRequestSchema, request.body);
    const authentication = await owner(request);
    const value = present();
    const listed = (await value.repository.readList(authentication.context, authentication.baseSession.tokenHash))
      .find((step) => step.dig_run_id.toLowerCase() === dig.toLowerCase());
    if (listed === undefined) throw new FailedStepsHttpError(404, "DIG_STEP_NOT_LISTED");
    const step = retryStepOf(listed as contract.FailedDigStep);
    if (step === null) throw new FailedStepsHttpError(409, "DIG_STEP_NOT_FAILED");
    // A chosen model must be one of the dig's panel: the list shows no other.
    for (const chosen of [input.writer_ref, input.checker_ref]) {
      if (chosen !== null && !listed.panel.includes(chosen)) throw new FailedStepsHttpError(422, "STAFF_INPUT_INVALID");
    }
    if (!await unlocked()) throw new FailedStepsHttpError(503, "STAFF_ALERT_UNAVAILABLE");
    const operationId = input.operation_id ?? randomUUID();
    const alert = await intents().mutation({ event: "GRANT", operationId, keyUserId: authentication.context.userId, actorStaffId: authentication.context.staffId,
      subjectStaffId: authentication.context.staffId, reason: { code: "SECURITY_RESPONSE" } });
    const opened = await value.repository.retry({ context: authentication.context, tokenHash: authentication.baseSession.tokenHash, runId: listed.dig_run_id,
      step, operationId, writerRef: input.writer_ref, checkerRef: input.checker_ref, alert });
    return contract.DigRetryResponseSchema.parse({ outcome: opened.outcome, attempt: opened.attempt });
  });
}
