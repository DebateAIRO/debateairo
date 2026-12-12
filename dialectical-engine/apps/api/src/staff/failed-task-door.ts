import { randomUUID } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import * as contract from "@debateai/contract";
import type { CryptoEnvelope } from "@debateai/crypto";
import type { FailedTaskHoldings, FailedTaskItemKind, FailedTaskOpened, FailedTaskRefusal, PostgresFailedTaskDoorRepository } from "@debateai/db";
import { exhaustive } from "@debateai/kernel";
import { RUN_STOP_CODES_NOT_OURS } from "../failed-tasks.js";
import { stopIsOurs } from "../run-continue.js";
import type { StaffAccessApplication, StaffAuthentication } from "./access.js";
import type { StaffAlertIntentProducer } from "./alerts.js";
import { sealedReplyGone } from "./ai-work-read.js";

/**
 * THE DOOR TO A FAILED TASK'S CONTENT, over HTTP (migration 0257). It extends 0235's "Read this reply" to what a debate or a dig that
 * stopped on our side holds: the message sent to an AI, an AI's reply, a page's text with its quotes, and the message our own check
 * stopped. The Owner, or a team member the Owner gave "may read AI work", while the server offers the reading (IMPROVE_READING_OFFERED).
 *
 * First the list of what the task holds, ids and kinds only, not audited. Then one opening per item, in 0235's order: a current staff
 * session; the server's setting; the team tools (the independent alert, carrying the opening's reference); the task's state read and
 * its stop judged by the one rule of whose stop it is (`stopIsOurs`); then one database transaction asks who may read again, checks the
 * task is still failed with that same stop, judges the stop again by the database's word-for-word copy of the rule (0256's
 * core.run_stop_is_ours, handed the same lists), that the item is the task's own and that its person's "Help us improve" is not off, writes
 * the opening's row and the staff audit row (GRANT, reason SECURITY_RESPONSE, reference `failed-task-read:<run>:<kind>:<item>`), and only then
 * hands back the sealed item. Only after that is the seal opened, under the debate's own key and its content lease (`openSealed`), and the
 * database asked every check again (`confirm`): a person who turned "Help us improve" off meanwhile, or a task that ran again, is
 * honoured and nothing is shown.
 *
 * The item goes to the reader's page and nowhere else: never logged, never cached (no-store), never written anywhere; a failure says a
 * code, never a word of it.
 */
export class FailedTaskDoorHttpError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

/** Where a kind's sealed value lives: its content carrier, keyed by the item's own id (a page's quotes by their extract id). */
export type FailedTaskCarrier = "ledger.call_prompt" | "ledger.raw_artifact" | "identity.web_page_text" | "identity.web_extract" | "identity.refused_prompt";
/** One sealed value to open under the debate's key. */
export type FailedTaskSealedValue = Readonly<{ carrier: FailedTaskCarrier; key: string; sealed: CryptoEnvelope }>;

export interface FailedTaskDoorStaffService {
  /** The server's setting IMPROVE_READING_OFFERED. */
  readonly offered: boolean;
  readonly repository: Pick<PostgresFailedTaskDoorRepository, "list" | "open" | "confirm">;
  /**
   * Opens sealed values of one debate under its own key, inside that debate's content lease, in the order given. Null when the debate was
   * erased or its key is gone; any other failure throws.
   */
  openSealed(input: Readonly<{ runId: string; values: readonly FailedTaskSealedValue[] }>): Promise<readonly unknown[] | null>;
}

type Route = (method: "GET" | "POST" | "DELETE", path: string, handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => void;

/** Each refusal's code; nothing was opened in any of them. */
export const FAILED_TASK_READ_REFUSAL_CODES: Readonly<Record<FailedTaskRefusal | "NOT_OURS", contract.FailedTaskReadRefusalCode>> = Object.freeze({
  NOT_OFFERED: "FAILED_TASK_READ_NOT_OFFERED", NOT_FAILED: "FAILED_TASK_READ_NOT_FAILED", NOT_OURS: "FAILED_TASK_READ_NOT_OURS",
  NOT_FOUND: "FAILED_TASK_READ_NOT_FOUND", GONE: "FAILED_TASK_READ_GONE", TURNED_OFF: "FAILED_TASK_READ_TURNED_OFF", EXPIRED: "FAILED_TASK_READ_EXPIRED"
});
const refusal = (outcome: FailedTaskRefusal | "NOT_OURS") =>
  new FailedTaskDoorHttpError(outcome === "NOT_FOUND" ? 404 : 409, FAILED_TASK_READ_REFUSAL_CODES[outcome]);
const UNAVAILABLE = () => new FailedTaskDoorHttpError(503, "STAFF_UNAVAILABLE");
function parsed<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new FailedTaskDoorHttpError(422, "STAFF_INPUT_INVALID");
  return result.data;
}

/**
 * The staff audit row's reference for one opening, which 0257's door writes and the independent alert carries: the debate (or dig)
 * read, the kind and the item, so the audit trail names whose task was read even after its item is swept. At most 105 characters.
 */
export const failedTaskReadReference = (runId: string, kind: FailedTaskItemKind, itemId: string): string =>
  `failed-task-read:${runId}:${kind.toLowerCase().replace("_", "-")}:${itemId}`;

/**
 * The door's state as the page reads it: a failed task whose stop was not ours lists nothing and opens nothing; with its person's "Help
 * us improve" off the database lists nothing either.
 */
export function failedTaskContentOf(holdings: FailedTaskHoldings): contract.FailedTaskContent {
  const notOurs = holdings.state === "OPEN" && !stopIsOurs(holdings.terminalReason);
  const listed = holdings.state === "OPEN" && !notOurs;
  return {
    run_id: holdings.runId, state: notOurs ? "NOT_OURS" : holdings.state, offered: holdings.offered,
    work_item_id: holdings.workItemId, failed_at: holdings.failedAt, holds_until: holdings.holdsUntil, stop_code: holdings.terminalReason,
    failures: holdings.failures, calls_total: listed ? holdings.callsTotal : 0,
    calls: listed ? holdings.calls.map((call) => ({ attempt_id: call.attemptId, at: call.at, site: call.site, model: call.model, outcome: call.outcome,
      prompt: call.prompt, reply_ref: call.replyRef })) : [],
    pages: listed ? holdings.pages.map((page) => ({ page_id: page.pageId, at: page.at, chars: page.chars, quotes: page.quotes })) : [],
    refused_prompts: listed ? holdings.refusedPrompts.map((refused) => ({ prompt_id: refused.promptId, refusal_no: refused.refusalNo, at: refused.at,
      code: refused.code, site: refused.site, kept: refused.kept })) : []
  };
}

/** The sealed values an opening hands back, each with its carrier and key, in the order `openedItemOf` reads them. */
export function sealedValuesOf(opened: FailedTaskOpened): readonly FailedTaskSealedValue[] {
  const carrier: FailedTaskCarrier = opened.kind === "PROMPT" ? "ledger.call_prompt" : opened.kind === "REPLY" ? "ledger.raw_artifact"
    : opened.kind === "PAGE" ? "identity.web_page_text" : "identity.refused_prompt";
  return [
    ...(opened.sealed === null ? [] : [{ carrier, key: opened.itemId, sealed: opened.sealed }]),
    ...opened.quotes.map((quote) => ({ carrier: "identity.web_extract" as const, key: quote.extractId, sealed: quote.sealed }))
  ];
}

/** What an opened item shows: its text, a refused reply's own words, a page's quotes. Null when a value is not of its kind's shape. */
export function openedItemOf(opened: FailedTaskOpened, values: readonly unknown[]): Readonly<{ text: string; detail: string | null;
  quotes: readonly Readonly<{ label: string; text: string }>[] }> | null {
  const sealedFirst = opened.sealed !== null;
  const main = sealedFirst ? values[0] : null;
  const quoteValues = sealedFirst ? values.slice(1) : values;
  const quotes: { label: string; text: string }[] = [];
  for (const [at, quote] of opened.quotes.entries()) {
    const value = quoteValues[at] as { quote?: unknown } | null | undefined;
    if (value === null || typeof value !== "object" || typeof value.quote !== "string") return null;
    quotes.push({ label: quote.label, text: value.quote });
  }
  switch (opened.kind) {
    case "PROMPT": {
      if (!sealedFirst) return opened.plain === null ? null : { text: opened.plain, detail: null, quotes };
      const value = main as { promptText?: unknown } | null;
      return value !== null && typeof value === "object" && typeof value.promptText === "string" ? { text: value.promptText, detail: null, quotes } : null;
    }
    case "REPLY": {
      if (!sealedFirst) return opened.plain === null ? null : { text: opened.plain, detail: null, quotes };
      const value = main as { rawText?: unknown; parseErrorDetail?: unknown } | null;
      if (value === null || typeof value !== "object" || typeof value.rawText !== "string") return null;
      const detail = value.parseErrorDetail ?? null;
      return detail !== null && typeof detail !== "string" ? null : { text: value.rawText, detail, quotes };
    }
    case "PAGE":
      return typeof main === "string" ? { text: main, detail: null, quotes } : null;
    case "REFUSED_PROMPT":
      // The packet the check was handed, as it was built: its form and its messages, shown as they are.
      return main !== null && typeof main === "object" ? { text: JSON.stringify(main, null, 2), detail: null, quotes } : null;
    default:
      return exhaustive(opened.kind);
  }
}

export function registerFailedTaskDoorRoutes(route: Route, service: () => FailedTaskDoorStaffService | undefined, access: () => StaffAccessApplication,
  intents: () => Pick<StaffAlertIntentProducer, "mutation">, auth: (request: FastifyRequest) => StaffAuthentication, unlocked: () => Promise<boolean>): void {
  const present = (): FailedTaskDoorStaffService => {
    const value = service();
    if (value === undefined) throw new FailedTaskDoorHttpError(404, "NOT_FOUND");
    return value;
  };

  route("GET", "/v1/admin/failed-task-content/:run", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    reply.header("Pragma", "no-cache");
    // A current staff session; whether it may read (the Owner, or a reader while offered) is the database's to say.
    const authentication = auth(request);
    await access().assertCurrent(authentication);
    const { run } = parsed(contract.FailedTaskContentParamsSchema, request.params);
    const value = present();
    let holdings: FailedTaskHoldings;
    try {
      holdings = await value.repository.list({ context: authentication.context, tokenHash: authentication.baseSession.tokenHash, runId: run.toLowerCase(),
        offered: value.offered });
    } catch (error) {
      // A read the database stopped at its time limit is the server's fault; every other failure stays the staff routes' own to name.
      if ((error as { code?: unknown } | null)?.code === "57014") throw UNAVAILABLE();
      throw error;
    }
    const page = contract.FailedTaskContentSchema.safeParse(failedTaskContentOf(holdings));
    if (!page.success) throw UNAVAILABLE();
    return page.data;
  });

  route("POST", "/v1/admin/failed-task-content/:run/:kind/:item/open", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    reply.header("Pragma", "no-cache");
    const authentication = auth(request);
    await access().assertCurrent(authentication);
    const params = parsed(contract.FailedTaskOpenParamsSchema, request.params);
    parsed(contract.FailedTaskOpenRequestSchema, request.body === undefined ? {} : request.body);
    const value = present();
    // The server does not offer the reading: refused for everyone, before anything is asked of the database.
    if (!value.offered) throw refusal("NOT_OFFERED");
    if (!await unlocked()) throw new FailedTaskDoorHttpError(503, "STAFF_ALERT_UNAVAILABLE");
    const { context } = authentication;
    const tokenHash = authentication.baseSession.tokenHash;
    const runId = params.run.toLowerCase();
    const itemId = params.item.toLowerCase();
    // The task's state and its stop, judged by the one rule of whose stop it is, before anything is written.
    const holdings = await value.repository.list({ context, tokenHash, runId, offered: value.offered });
    if (holdings.state !== "OPEN") throw refusal(holdings.state);
    if (holdings.terminalReason === null || !stopIsOurs(holdings.terminalReason)) throw refusal("NOT_OURS");
    // A new operation for every opening: each one is its own audit row, named by the reference the alert carries.
    const operationId = randomUUID();
    const alert = await intents().mutation({ event: "GRANT", operationId, keyUserId: context.userId, actorStaffId: context.staffId,
      subjectStaffId: context.staffId, reason: { code: "SECURITY_RESPONSE", ticketRef: failedTaskReadReference(runId, params.kind, itemId) } });
    const opened = await value.repository.open({ context, tokenHash, runId, kind: params.kind, itemId, reason: holdings.terminalReason, operationId,
      alert, offered: value.offered, notOurs: RUN_STOP_CODES_NOT_OURS });
    if (opened.outcome !== "OPEN") throw refusal(opened.outcome);
    // Written down; only now is the seal opened.
    let shown: ReturnType<typeof openedItemOf>;
    const values = sealedValuesOf(opened);
    try {
      const plainValues = values.length === 0 ? [] : await value.openSealed({ runId, values });
      shown = plainValues === null ? null : openedItemOf(opened, plainValues);
    } catch (error) {
      if (!sealedReplyGone(error)) throw UNAVAILABLE();
      shown = null;
    }
    if (shown === null) throw refusal("GONE");
    // Asked again after the opening: the person may have turned "Help us improve" off meanwhile, or the task ran again.
    const confirmed = await value.repository.confirm({ context, tokenHash, operationId, offered: value.offered, notOurs: RUN_STOP_CODES_NOT_OURS });
    if (confirmed !== "OPEN") throw refusal(confirmed);
    const answer = contract.FailedTaskOpenedSchema.safeParse({ kind: opened.kind, item_id: opened.itemId, opened_at: opened.openedAt, text: shown.text,
      detail: shown.detail, quotes: shown.quotes, facts: { site: opened.facts.site, model: opened.facts.model, outcome: opened.facts.outcome,
        code: opened.facts.code, at: opened.facts.at, chars: opened.facts.chars, parse_status: opened.facts.parseStatus } });
    if (!answer.success) throw UNAVAILABLE();
    return answer.data;
  });
}
