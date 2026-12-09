import { connect } from "node:net";
import type { FastifyReply, FastifyRequest } from "fastify";
import * as contract from "@debateai/contract";
import type { PostgresToolsUnlockAlertRepository, PostgresToolsUnlockRepository, ToolsUnlockStanding, ToolsUnlockUnalerted } from "@debateai/db";
import type { StaffAccessApplication, StaffAuthentication } from "./access.js";
import type { StaffAlertIntentProducer } from "./alerts.js";

/**
 * THE KEY TOUCH UNLOCKS THE TEAM TOOLS, over HTTP (migration 0245). Every change on the Team page needs the independent security
 * alert's fresh proof, which only root's unlock service on the server keeps, for one hour at a time. Where the server has root's
 * request service (the setting STAFF_TOOLS_UNLOCK_SOCKET_PATH), a team member's key touch asks for that hour by itself:
 *  1. the page reads the lock (GET /v1/admin/tools-unlock): LOCKED, UNLOCKING or UNLOCKED, and until when;
 *  2. right after the key touch that opened the page, while the tools are locked, it asks (POST): the database writes a note only
 *     for an active member whose staff session the key opened in the last 5 minutes, at most ten hours a UTC day; then root's
 *     request service is woken through its socket. The socket carries no authority: root reads the note from the database, takes
 *     it once and starts the hour, and answers one line (started, already running, or refused with a code);
 *  3. at the next unlock (normally the hour that note started), the note's staff audit row and its independent alert are written
 *     (ToolsUnlockAlertRecorder, outside any request): one row and one email for each ask root took. The row records the ask, so
 *     it stays true when that hour did not start.
 * Every existing refusal stays: each change still checks the alert proof itself, and what a member may change is still their own
 * permissions. Without the setting there is no service and both routes answer 404: the page is as it was.
 */
export class ToolsUnlockHttpError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
/**
 * The hour and the wait: `windowMs` is the unlock service's own window (deploy/preview-lifecycle/v1/unlock-team-tools.mjs WINDOW_MS),
 * which the database counts too; `pokeTimeoutMs` is how long the site waits for root's one line, above the sum of root's own limits
 * (team-unlock-request.mjs REQUEST.limitsMs); `unalertedPerTick` is how many notes still owed their audit row one tick reads: the
 * database's own cap, and as many as root takes in a day, so notes that cannot be written never hold an older one back.
 */
export const TOOLS_UNLOCK = Object.freeze({ windowMs: 60 * 60 * 1000, pokeTimeoutMs: 25_000, unalertedPerTick: 10 });
/** The reference of the note's audit row and alert, the same words the database writes (migration 0245). */
export const TOOLS_UNLOCK_AUDIT_REFERENCE = "team-tools-unlock" as const;
/** Root's answer: the hour started, it was already running, or root refused with its code; or no answer at all. */
export type ToolsUnlockAnswer = Readonly<{ outcome: "STARTED" } | { outcome: "RUNNING" } | { outcome: "REFUSED"; code: string } | { outcome: "UNREACHABLE" }>;
export interface ToolsUnlockStaffService {
  repository: Pick<PostgresToolsUnlockRepository, "request" | "read">;
  /** Wakes root's request service once and reads its one line; never throws. */
  poke(): Promise<ToolsUnlockAnswer>;
}

/** What the page shows: the database's standing (at the database's clock) and whether the alert proof is fresh now. */
export function toolsUnlockStateOf(standing: ToolsUnlockStanding, ready: boolean): contract.ToolsUnlockState {
  const counts = { used_today: standing.usedToday, day_limit: standing.dayLimit };
  if (ready) return { state: "UNLOCKED", until: standing.until !== null && standing.until.getTime() > standing.now.getTime() ? standing.until.toISOString() : null, ...counts };
  if (standing.pending || standing.startedAt !== null) return { state: "UNLOCKING", until: null, ...counts };
  return { state: "LOCKED", until: null, ...counts };
}

const ANSWER_CODE = /^[A-Z][A-Z0-9_]{1,47}$/u;
/** Root's one line, read strictly: anything else is no answer. */
export function toolsUnlockAnswerOf(line: string): ToolsUnlockAnswer {
  let value: unknown;
  try { value = JSON.parse(line); } catch { return { outcome: "UNREACHABLE" }; }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return { outcome: "UNREACHABLE" };
  const row = value as Record<string, unknown>, keys = Object.keys(row).sort().join(",");
  if ((row.outcome === "STARTED" || row.outcome === "RUNNING") && keys === "outcome") return { outcome: row.outcome };
  if (row.outcome === "REFUSED" && keys === "code,outcome" && typeof row.code === "string" && ANSWER_CODE.test(row.code)) return { outcome: "REFUSED", code: row.code };
  return { outcome: "UNREACHABLE" };
}

/**
 * The port to root's request service. One connection: a short line out (root ignores what it says), one line back, then the
 * connection closes. Root's socket admits one connection at a time and drops the others at once, so a connection closed with no
 * answer is tried again, at most `tries` times in all, `spacingMs` apart. A socket that is not there or not ours to open is no
 * answer at once. Never throws.
 */
export function createToolsUnlockSocketPoke(path: string, options: Readonly<{ timeoutMs?: number; tries?: number; spacingMs?: number }> = {}): () => Promise<ToolsUnlockAnswer> {
  const timeoutMs = options.timeoutMs ?? TOOLS_UNLOCK.pokeTimeoutMs, tries = options.tries ?? 3, spacingMs = options.spacingMs ?? 1_500;
  const once = (): Promise<ToolsUnlockAnswer | "BUSY"> => new Promise((resolve) => {
    let bytes = Buffer.alloc(0), done = false;
    const socket = connect({ path });
    const finish = (answer: ToolsUnlockAnswer | "BUSY") => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(answer);
    };
    const timer = setTimeout(() => finish({ outcome: "UNREACHABLE" }), timeoutMs);
    socket.once("connect", () => socket.end("unlock\n"));
    socket.on("data", (chunk: Buffer) => {
      bytes = Buffer.concat([bytes, chunk]);
      const end = bytes.indexOf(0x0a);
      if (end >= 0) finish(toolsUnlockAnswerOf(bytes.subarray(0, end).toString("utf8")));
      else if (bytes.length > 512) finish({ outcome: "UNREACHABLE" });
    });
    socket.once("error", (error: NodeJS.ErrnoException) => finish(error.code === "ENOENT" || error.code === "EACCES" ? { outcome: "UNREACHABLE" } : "BUSY"));
    socket.once("close", () => finish("BUSY"));
  });
  return async () => {
    for (let attempt = 1; ; attempt++) {
      const answer = await once();
      if (answer !== "BUSY") return answer;
      if (attempt >= tries) return { outcome: "UNREACHABLE" };
      await new Promise((resolve) => setTimeout(resolve, spacingMs));
    }
  };
}

type Route = (method: "GET" | "POST" | "DELETE", path: string, handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) => void;
const databaseRefusal = (error: unknown): string | null => {
  const message = error instanceof Error ? error.message : "";
  return (error as { code?: unknown } | null)?.code === "P0001" && (message === "TOOLS_UNLOCK_TOUCH_STALE" || message === "TOOLS_UNLOCK_DAY_LIMIT") ? message : null;
};
/**
 * The database not answering: the bounded read's deadline (AUTHORITY_CHECK_UNAVAILABLE), a connection that failed (SQLSTATE class 08,
 * or a socket error with no SQLSTATE), a statement cancelled or the server shutting down (57) or out of resources (53). It is the
 * server's fault, 503, never the person's 403. A refusal the database decided (42501 and the rest) stays the staff routes' own.
 */
export function toolsUnlockDatabaseDown(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.message === "AUTHORITY_CHECK_UNAVAILABLE") return true;
  const code = (error as { code?: unknown }).code;
  if (typeof code !== "string") return true;
  return /^(08|53|57)[0-9A-Z]{3}$/u.test(code) || /^E[A-Z]+$/u.test(code);
}
const answered = async <T>(work: Promise<T>): Promise<T> => {
  try { return await work; } catch (error) {
    if (databaseRefusal(error) === null && toolsUnlockDatabaseDown(error)) throw new ToolsUnlockHttpError(503, "STAFF_UNAVAILABLE");
    throw error;
  }
};

/**
 * `ready` is whether the alert proof is fresh now (the staff runtime's readiness; never true when the site composes none). Any
 * active member with a current staff session may read and ask; the database decides again, inside the request.
 */
export function registerToolsUnlockRoutes(route: Route, service: () => ToolsUnlockStaffService | undefined, access: () => StaffAccessApplication,
  auth: (request: FastifyRequest) => StaffAuthentication, ready: () => Promise<boolean>): void {
  const present = (): ToolsUnlockStaffService => {
    const value = service();
    if (value === undefined) throw new ToolsUnlockHttpError(404, "NOT_FOUND");
    return value;
  };
  const stateNow = async (value: ToolsUnlockStaffService, authentication: StaffAuthentication) => {
    const unlocked = await ready();
    return contract.ToolsUnlockStateSchema.parse(toolsUnlockStateOf(await answered(value.repository.read(authentication.context, authentication.baseSession.tokenHash)), unlocked));
  };
  route("GET", "/v1/admin/tools-unlock", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const value = present();
    const authentication = auth(request);
    await access().assertCurrent(authentication);
    return stateNow(value, authentication);
  });
  route("POST", "/v1/admin/tools-unlock", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const value = present();
    if (!contract.ToolsUnlockRequestSchema.safeParse(request.body ?? {}).success) throw new ToolsUnlockHttpError(422, "STAFF_INPUT_INVALID");
    const authentication = auth(request);
    await access().assertCurrent(authentication);
    // Already unlocked (by hand, or an hour asked earlier): nothing is asked again.
    if (await ready()) return stateNow(value, authentication);
    let outcome: Awaited<ReturnType<ToolsUnlockStaffService["repository"]["request"]>>;
    try {
      outcome = await answered(value.repository.request(authentication.context, authentication.baseSession.tokenHash));
    } catch (error) {
      const refusal = databaseRefusal(error);
      if (refusal === "TOOLS_UNLOCK_TOUCH_STALE") throw new ToolsUnlockHttpError(409, refusal);
      if (refusal === "TOOLS_UNLOCK_DAY_LIMIT") throw new ToolsUnlockHttpError(429, refusal);
      throw error;
    }
    // An hour root took a note for is starting: root is not woken again.
    if (outcome !== "STARTING") {
      const answer = await value.poke();
      if (answer.outcome === "REFUSED" && answer.code === "DAY_LIMIT") throw new ToolsUnlockHttpError(429, "TOOLS_UNLOCK_DAY_LIMIT");
      if (answer.outcome !== "STARTED" && answer.outcome !== "RUNNING") throw new ToolsUnlockHttpError(503, "TOOLS_UNLOCK_UNAVAILABLE");
    }
    return stateNow(value, authentication);
  });
}

/**
 * The note's staff audit row and independent alert, written outside any request at the next unlock: 0088's guards refuse both
 * while the tools are locked, so nothing is tried before the alert proof is fresh. The row records that a key touch asked for the
 * team tools to be unlocked and root took the ask. The alert is sealed for the key of the member who touched the key, as every
 * change's alert names its own actor: 0085's change event GRANT, reason SECURITY_RESPONSE, reference "team-tools-unlock". Newest
 * first, as many as a day holds; one that fails is logged with no id and tried again at the next tick, for a day (the database
 * stops offering it after that).
 */
export class ToolsUnlockAlertRecorder {
  constructor(private readonly dependencies: Readonly<{
    repository: Pick<PostgresToolsUnlockAlertRepository, "readUnalerted" | "recordAlert">;
    intents: Pick<StaffAlertIntentProducer, "mutation">;
    readiness: () => Promise<"READY" | "UNAVAILABLE">;
    logEvent?: (line: string) => void;
  }>) { }

  async record(): Promise<number> {
    let notes: readonly ToolsUnlockUnalerted[];
    try {
      notes = await this.dependencies.repository.readUnalerted(TOOLS_UNLOCK.unalertedPerTick);
    } catch {
      this.dependencies.logEvent?.(JSON.stringify({ event: "api.staff.tools_unlock_alert_failed", reason: "UNREADABLE" }));
      return 0;
    }
    if (notes.length === 0 || await this.dependencies.readiness() !== "READY") return 0;
    let recorded = 0;
    for (const note of notes) {
      try {
        const alertIntent = await this.dependencies.intents.mutation({ event: "GRANT", operationId: note.operationId, keyUserId: note.userId,
          actorStaffId: note.staffId, subjectStaffId: note.staffId, reason: { code: "SECURITY_RESPONSE", ticketRef: TOOLS_UNLOCK_AUDIT_REFERENCE } });
        if (await this.dependencies.repository.recordAlert(note.requestId, alertIntent) === "RECORDED") recorded++;
      } catch {
        this.dependencies.logEvent?.(JSON.stringify({ event: "api.staff.tools_unlock_alert_failed", reason: "NOT_RECORDED" }));
      }
    }
    return recorded;
  }
}
