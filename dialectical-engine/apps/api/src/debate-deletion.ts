import type { FastifyInstance, FastifyRequest } from "fastify";
import { DebateDeletionSchema, type DebateDeletion } from "@debateai/contract";
import { hashToken } from "@debateai/crypto";
import {
  DEBATE_DELETION_DEFAULTS, runIsLeaving, type AuthSourceContext, type DebateDeletionCoordinator, type PostgresDeletionPassRepository, type PostgresOwnDeletionsRepository
} from "@debateai/db";
import { exhaustive } from "@debateai/kernel";
import type { Pool } from "pg";
import { z } from "zod";
import type { AskApplication } from "./index.js";
import type { AuthenticatedSession } from "./sessions.js";

/**
 * A person's Delete as the API carries it (migration 0295): the press is kept, a first pass starts at once, and the API's own timer brings
 * every request to its end, so nothing depends on the page that pressed. From the press on the debate and its digs are found by no route
 * and stand in no list: `withoutLeavingDebates` for the reads, `registerLeavingDoor` for everything asked of a run by its id.
 */
export interface DebateDeletionApplication {
  press(input: Readonly<{ runId: string; authenticated: AuthenticatedSession; grantToken: string; source: AuthSourceContext }>): Promise<DebateDeletionPressed>;
  /** Null: this person never asked for it, or it is not theirs. */
  read(input: Readonly<{ runId: string; authenticated: AuthenticatedSession }>): Promise<DebateDeletion | null>;
  isLeaving(runId: string): Promise<boolean>;
  /** The same for the debate an answer belongs to. */
  isAnswerLeaving(answerId: string): Promise<boolean>;
  /** The person's own runs that are leaving or gone. */
  leavingRuns(ownerRef: string): Promise<readonly string[]>;
}
/** NOT_KEPT: a lock the press needs did not come free; nothing was kept and the confirmation is still good. */
export type DebateDeletionPressed = "CLEANED" | "PENDING" | "PUBLISHED" | "LEGACY_RESIDUAL" | "DIG_NOT_DELETABLE" | "DIG_RULE_UNREAD" | "NOT_KEPT" | "NOT_FOUND";

/** How long the press's answer waits for its first pass: most debates are gone by then, and the page can say so at once. */
const FIRST_PASS_WAIT_MS = 1_500;

export class PostgresDebateDeletionApplication implements DebateDeletionApplication {
  constructor(
    private readonly coordinator: Pick<DebateDeletionCoordinator, "press" | "pass">,
    private readonly own: Pick<PostgresOwnDeletionsRepository, "read" | "leavingRuns">,
    private readonly pool: Pick<Pool, "query">,
    private readonly log: (line: string) => void = (line) => { console.error(line); }
  ) {}

  async press(input: Parameters<DebateDeletionApplication["press"]>[0]): Promise<DebateDeletionPressed> {
    const outcome = await this.coordinator.press({ runId: input.runId, userId: input.authenticated.userId, ownerRef: input.authenticated.ownerRef,
      sessionId: input.authenticated.session.session_id, grantTokenHash: hashToken("step-up-grant", input.grantToken) });
    switch (outcome) {
      case "KEPT": {
        const pass = this.coordinator.pass(input.runId, input.source).catch(() => { this.log("[DEBATE_DELETION_PENDING]"); return "MARKING" as const; });
        let timer: ReturnType<typeof setTimeout> | undefined;
        const state = await Promise.race([pass, new Promise<"MARKING">((resolve) => { timer = setTimeout(() => { resolve("MARKING"); }, FIRST_PASS_WAIT_MS); })]);
        clearTimeout(timer);
        return state === "DONE" ? "CLEANED" : state === "WENT_PUBLIC" ? "PUBLISHED" : "PENDING";
      }
      case "LEAVING": return "PENDING";
      case "ERASED": return "CLEANED";
      case "PUBLISHED": return "PUBLISHED";
      case "LEGACY": return "LEGACY_RESIDUAL";
      case "DIG_NOT_DELETABLE": return "DIG_NOT_DELETABLE";
      case "DIG_RULE_UNREAD": this.log("[DEBATE_DELETION_DIG_RULE_UNREAD]"); return "DIG_RULE_UNREAD";
      case "BUSY": this.log("[DEBATE_DELETION_NOT_KEPT]"); return "NOT_KEPT";
      case "NOT_FOUND": return "NOT_FOUND";
      default: return exhaustive(outcome);
    }
  }

  async read(input: Parameters<DebateDeletionApplication["read"]>[0]): Promise<DebateDeletion | null> {
    const found = await this.own.read(input.authenticated.ownerRef, input.runId);
    return found === null ? null : DebateDeletionSchema.parse({ state: found.state, asked_at: found.askedAt });
  }
  isLeaving(runId: string): Promise<boolean> { return runIsLeaving(this.pool, runId); }
  async isAnswerLeaving(answerId: string): Promise<boolean> {
    const result = await this.pool.query<{ leaving: boolean }>(
      "SELECT COALESCE(bool_or(debate_deletion.is_leaving(answer.run_id)), false) AS leaving FROM serve.answer AS answer WHERE answer.answer_id = $1::uuid", [answerId]);
    return result.rows[0]?.leaving === true;
  }
  leavingRuns(ownerRef: string): Promise<readonly string[]> { return this.own.leavingRuns(ownerRef); }
}

/**
 * The debates as every route reads them, without those being deleted: a debate, its answer and its place in the list are not there from the
 * press on, also where one route reads a debate on the way to something else.
 */
export function withoutLeavingDebates(application: AskApplication, deletions: Pick<DebateDeletionApplication, "isLeaving" | "leavingRuns">): AskApplication {
  const reads: Partial<AskApplication> = {
    readRun: async (runId, ...rest) => await deletions.isLeaving(runId) ? null : application.readRun(runId, ...rest),
    readRunAnswer: async (runId, ...rest) => await deletions.isLeaving(runId) ? null : application.readRunAnswer(runId, ...rest),
    readAnswer: async (...asked) => {
      const answer = await application.readAnswer(...asked);
      return answer === null || await deletions.isLeaving(answer.run_ref) ? null : answer;
    },
    // An open stream of the debate ends, as it does for any run that is no longer the person's to read.
    ...(application.eventMark === undefined ? {} : {
      eventMark: async (runId, ...rest) => await deletions.isLeaving(runId) ? null : application.eventMark!(runId, ...rest) }),
    readAnswerIndex: async (session, limit, offset, ownership) => {
      const index = await application.readAnswerIndex(session, limit, offset, ownership);
      const ownerRef = ownership?.ownerRef ?? null;
      if (ownerRef === null || index.items.length + index.open_runs.length === 0) return index;
      const leaving = new Set(await deletions.leavingRuns(ownerRef));
      const stays = (row: Readonly<{ run_ref: string }>) => !leaving.has(row.run_ref.toLowerCase());
      return { ...index, items: index.items.filter(stays), open_runs: index.open_runs.filter(stays) };
    }
  };
  return new Proxy(application, { get(target, name) {
    if (Object.hasOwn(reads, name)) return reads[name as keyof AskApplication];
    const value: unknown = Reflect.get(target, name, target);
    return typeof value === "function" ? value.bind(target) : value;
  } });
}

/** Make public on a debate its person has deleted: the one door that says why. */
export const DEBATE_DELETED = "DEBATE_DELETED";

/** What each route of an answer says of one that is not there. */
const ANSWER_ROUTE_MISSING: Readonly<Record<string, string>> = Object.freeze({
  "/v1/answers/:id": "ANSWER_NOT_FOUND", "/v1/answers/:id/inspection": "INSPECTION_NOT_FOUND", "/v1/answers/:id/ledger-digest": "LEDGER_DIGEST_NOT_FOUND",
  "/v1/answers/:id/story": "STORY_NOT_FOUND", "/v1/answers/:id/disclosure": "DISCLOSURE_NOT_FOUND", "/v1/answers/:id/map": "MAP_VIEW_NOT_FOUND",
  "/v1/answers/:id/nodes/:nodeId": "NODE_NOT_FOUND", "/v1/answers/:id/investigations/:gapRef": "INVESTIGATION_GAP_NOT_FOUND",
  "/v1/answers/:id/memory-link/unlink": "MEMORY_LINK_NOT_FOUND"
});
const uuidsOf = (values: readonly unknown[]): readonly string[] => values.flatMap((value) => {
  const id = z.uuid().safeParse(value);
  return id.success ? [id.data] : [];
});
const memberOf = (value: unknown, name: string): unknown => typeof value === "object" && value !== null && Object.hasOwn(value, name)
  ? (value as Readonly<Record<string, unknown>>)[name] : undefined;

type LeavingReads = Pick<DebateDeletionApplication, "isLeaving" | "isAnswerLeaving" | "read">;

/** What a request is answered when the debate it is about is being deleted or is gone; null when it is about none, or about one that stands. */
export async function leavingAnswerOf(request: FastifyRequest, deletions: LeavingReads): Promise<Readonly<{ status: 404 | 409; body: Readonly<Record<string, string>> }> | null> {
  if (request.is404 || request.authenticatedSession === undefined) return null;
  const route = request.routeOptions.url ?? "";
  if (route === "/v1/asks" || route.startsWith("/v1/asks/")) {
    const asked = request.body;
    for (const parentId of uuidsOf([memberOf(asked, "parent_run_id"), memberOf(memberOf(asked, "parent"), "parent_run_id"),
      memberOf(memberOf(asked, "context"), "parent_run_id")])) {
      if (await deletions.isLeaving(parentId)) return { status: 404, body: { error: "RUN_NOT_FOUND" } };
    }
    return null;
  }
  const missing = ANSWER_ROUTE_MISSING[route];
  if (missing !== undefined) {
    const answerId = z.uuid().safeParse((request.params as Readonly<{ id?: unknown }>).id);
    return answerId.success && await deletions.isAnswerLeaving(answerId.data) ? { status: 404, body: { error: missing } } : null;
  }
  if (route !== "/v1/runs/:id" && !route.startsWith("/v1/runs/:id/")) return null;
  const runId = z.uuid().safeParse((request.params as Readonly<{ id?: unknown }>).id);
  if (!runId.success || !await deletions.isLeaving(runId.data)) return null;
  // Only the person who deleted it is told so. For anybody else the route's own words stand: a debate that is not there, or, to the owner
  // of one our check deleted, that it did; it reads nothing of an erased debate and publishes none (`publish_may_go_on`).
  if (route === "/v1/runs/:id/publish") {
    if (await deletions.read({ runId: runId.data, authenticated: request.authenticatedSession }) === null) return null;
    return { status: 409, body: { error: DEBATE_DELETED, message: DEBATE_DELETED } };
  }
  return { status: 404, body: { error: route === "/v1/runs/:id/answer" ? "ANSWER_NOT_SERVED" : "RUN_NOT_FOUND" } };
}

/**
 * Everything asked of a run by its id (its answer, events, Continue, report, checks, links, emails), of its answer by the answer's id, and
 * every question whose start or preparation names it as the debate to dig, answers that route's not found while the run is being deleted or
 * is gone, before its handler reads, charges, asks an AI or starts anything.
 */
export function registerLeavingDoor(api: FastifyInstance, deletions: LeavingReads): void {
  api.addHook("preHandler", async (request, reply) => {
    const gone = await leavingAnswerOf(request, deletions);
    return gone === null ? undefined : reply.status(gone.status).send(gone.body);
  });
}

/**
 * One look: the deletions that are due, then the kept questions whose moment has come; once a minute, the notes of deletions finished 30 days
 * ago go, and one line is written when a deletion is late, at most once in ten minutes. Each part on its own, so that one that fails never holds the other back.
 */
export function debateDeletionPass(deps: Readonly<{
  coordinator: Pick<DebateDeletionCoordinator, "sweep">;
  passes: Pick<PostgresDeletionPassRepository, "takeQuestions" | "overdue" | "retire">;
  removeQuestion(caller: Readonly<{ ownerRef: string; userId: string }>, savedQuestionId: string): Promise<void>;
  accountOf(ownerRef: string): Promise<string | null>;
  source(): AuthSourceContext;
  log(line: string): void;
  clock?(): number;
}>): () => Promise<void> {
  const now = deps.clock ?? Date.now;
  let saidAt = Number.NEGATIVE_INFINITY;
  let lookedAt = Number.NEGATIVE_INFINITY;
  return async () => {
    try { await deps.coordinator.sweep(deps.source); } catch { deps.log("[DEBATE_DELETION_PENDING]"); }
    try {
      for (const { savedQuestionId, ownerRef } of await deps.passes.takeQuestions(DEBATE_DELETION_DEFAULTS.batch)) {
        try {
          const userId = await deps.accountOf(ownerRef);
          if (userId !== null) await deps.removeQuestion({ ownerRef, userId }, savedQuestionId);
        } catch { deps.log("[SAVED_QUESTION_DELETION_PENDING]"); }
      }
    } catch { deps.log("[SAVED_QUESTION_DELETION_PENDING]"); }
    if (now() - lookedAt < 60_000) return;
    lookedAt = now();
    try { await deps.passes.retire(DEBATE_DELETION_DEFAULTS.retireBatch); } catch { deps.log("[DEBATE_DELETION_NOTES_PENDING]"); }
    try {
      const late = await deps.passes.overdue(DEBATE_DELETION_DEFAULTS.overdueSeconds);
      if (late > 0 && now() - saidAt >= DEBATE_DELETION_DEFAULTS.overdueEveryMs) {
        saidAt = now();
        deps.log(`[DEBATE_DELETION_NOT_FINISHED] count=${late}`);
      }
    } catch { deps.log("[DEBATE_DELETION_PENDING]"); }
  };
}
