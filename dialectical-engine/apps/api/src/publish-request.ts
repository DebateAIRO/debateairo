import { PublicationRefusalStatementSchema, type Answer, type PublicationRefusalStatement, type PublishRequestState, type PublishWait } from "@debateai/contract";
import { hashToken } from "@debateai/crypto";
import type { PostgresPublishRequestRepository, PublishRequestListMark, PublishRequestPress, PublishRequestRead, PublishRequestResult, PublishRequestTry } from "@debateai/db";
import { exhaustive, type TeamAlarmFact } from "@debateai/kernel";
import type { RefusedKind } from "./publication-check/check.js";
import { PUBLISH_WAIT_DEFAULTS } from "./publish-wait.js";
import type { AuthenticatedSession } from "./sessions.js";

/*
 * MAKE PUBLIC IS A REQUEST THE SITE KEEPS AND FINISHES BY ITSELF (migration 0296).
 *
 * The press writes one row and answers. From there the site does the rest: this sweep takes each request that is due, asks the checks and
 * publishes, or records why not. A closed page, a sign-out, a restart and an evening without AIs change nothing but the time it takes.
 *
 * - One server tries a request at a time, by a claim it keeps alive while it works. A server that goes down leaves a claim that runs out.
 * - While no AI answers, no try is the last one. What an AI already answered is kept as soon as it is known, so a later try asks only what
 *   is still open and nothing is bought twice.
 * - A refusal by a check is an answer and ends the request with its reason. Only "no AI answered" waits. The refused copy is kept by its
 *   digest: pressed again unchanged, it is refused again at once and no AI is asked.
 * - An AI that answers and never usably is paid each time, so those tries are counted (in the row, whatever happens between them) and the
 *   last one ends the request, with the team told. A failure of the site's own is never told as busy AIs; the team is told of it too.
 * - The conditions that need no AI (the account's safety, the debate still there, the team's decision) are asked in the database, at every
 *   pass, for every open request, whatever it waits for.
 */

/** What the routes need, on the request login inside the owner's own request. */
export type PublishRequests = Readonly<{
  /** Keeps the press, spending its confirmation, and has the sweep look at once. */
  open(input: Readonly<{ runId: string; authenticated: AuthenticatedSession; grantToken: string; answer: Answer;
    copy: Readonly<{ digest: string; pseudonym: string }> }>): Promise<PublishRequestPress>;
  /** The debate's latest request as its owner's page tells it; NONE when there is nothing to tell. */
  readOwn(input: Readonly<{ runId: string; authenticated: AuthenticatedSession }>): Promise<PublishRequestState>;
  markSeen(input: Readonly<{ runId: string; authenticated: AuthenticatedSession }>): Promise<void>;
  /** For a page of the owner's list: WAITING, or NOT_PUBLISHED for an ending not seen yet, by run id (lower case). */
  readOwnList(input: Readonly<{ runIds: readonly string[]; authenticated: AuthenticatedSession }>): Promise<ReadonlyMap<string, PublishRequestListMark["state"]>>;
  cancel(input: Readonly<{ runId: string; authenticated: AuthenticatedSession }>): Promise<"STOPPED" | "NOT_OPEN">;
}>;

/** The most debates one page of the owner's list asks about (0296's identity.read_own_publish_requests answers for 256 at most). */
const OWN_LIST_MOST = 256;

export function publishRequestsOf(repository: Pick<PostgresPublishRequestRepository, "open" | "readOwn" | "markSeen" | "readOwnList" | "cancel">,
  wake: () => void): PublishRequests {
  return Object.freeze({
    open: async ({ runId, authenticated, grantToken, answer, copy }) => {
      const press = await repository.open({ runId, userId: authenticated.userId, ownerRef: authenticated.ownerRef, sessionId: authenticated.session.session_id,
        grantTokenHash: hashToken("step-up-grant", grantToken), answerId: answer.answer_id, answerVersion: answer.answer_version,
        publicCopyDigest: copy.digest, expectedPseudonym: copy.pseudonym });
      if (press === "ASKED") wake();
      return press;
    },
    readOwn: async ({ runId, authenticated }) => publishRequestStateOf(await repository.readOwn(authenticated.ownerRef, runId)),
    markSeen: async ({ runId, authenticated }) => { await repository.markSeen(authenticated.ownerRef, runId); },
    readOwnList: async ({ runIds, authenticated }) => {
      const asked = [...new Set(runIds.map((runId) => runId.toLowerCase()))].slice(0, OWN_LIST_MOST);
      if (asked.length === 0) return new Map();
      const marks = await repository.readOwnList(authenticated.ownerRef, asked);
      return new Map(marks.map((mark) => [mark.run_id.toLowerCase(), mark.state] as const));
    },
    cancel: ({ runId, authenticated }) => repository.cancel(authenticated.ownerRef, runId)
  });
}

/** The page's view of a request the database read. */
export function publishRequestStateOf(read: PublishRequestRead | null): PublishRequestState {
  const none = Object.freeze({ state: "NONE" as const });
  if (read === null) return none;
  switch (read.stage) {
    // A version being prepared is still the check's own work to the page until that work has words of its own.
    case "CHECKING": case "PREPARING_VERSION": return Object.freeze({ state: "CHECKING" as const });
    case "WAITING_FOR_AIS": return Object.freeze({ state: "WAITING_FOR_AIS" as const,
      next_try_at: read.next_try_at === null ? null : new Date(read.next_try_at).toISOString() });
    case "WAITING_FOR_SITE": return Object.freeze({ state: "WAITING_FOR_SITE" as const });
    case "NEEDS_TEAM": return Object.freeze({ state: "NEEDS_TEAM" as const });
    case "WITH_TEAM": return Object.freeze({ state: "WITH_TEAM" as const });
    case "PUBLIC": return read.publication_ref === null ? none : Object.freeze({ state: "PUBLIC" as const, public_ref: read.publication_ref });
    case "ENDED": {
      if (read.reason === null) return none;
      if (read.reason !== "REFUSED") return Object.freeze({ state: "ENDED" as const, reason: read.reason });
      const statement = PublicationRefusalStatementSchema.safeParse(read.statement);
      // A statement that no longer reads as the contract's is not guessed at: the debate is simply not one that may go public.
      return statement.success ? Object.freeze({ state: "ENDED" as const, reason: "REFUSED" as const, statement: statement.data,
        ...(read.same_text ? { same_text: true as const } : {}) })
        : Object.freeze({ state: "ENDED" as const, reason: "NOT_ALLOWED" as const });
    }
    case "NEEDS_ANSWER": case "KEPT_PRIVATE": case "STOPPED": return none;
    default: return exhaustive(read.stage);
  }
}

/**
 * The same request for a page opened before this read existed, which knows only the older wait (RunVisibility's `publish_wait`): an open one
 * is WAITING, and an ending only where that page's words for it are true. Null: nothing it could say truly.
 */
export function olderWaitOf(request: PublishRequestState): PublishWait | null {
  switch (request.state) {
    case "CHECKING": case "WAITING_FOR_AIS": case "WAITING_FOR_SITE": case "WITH_TEAM": return Object.freeze({ state: "WAITING" as const });
    case "NEEDS_TEAM": return Object.freeze({ state: "APPROVAL_REQUIRED" as const });
    case "ENDED": return request.statement !== undefined ? Object.freeze({ state: "REFUSED" as const, statement: request.statement })
      : request.reason === "ANSWER_CHANGED" || request.reason === "PEN_NAME_CHANGED" ? Object.freeze({ state: "CHANGED" as const })
      : request.reason === "NOT_CHECKED" ? Object.freeze({ state: "NOT_CHECKED" as const }) : null;
    case "NONE": case "PUBLIC": return null;
    default: return exhaustive(request);
  }
}

/** How one try ended (publications.ts publishRequestedDebate). */
export type RequestedPublishOutcome =
  | Readonly<{ kind: "PUBLISHED" }>
  /** No AI answered a check: it waits, and the page says so. */
  | Readonly<{ kind: "WAITING_FOR_AIS" }>
  /** An AI answered, and was paid, and no part more of the check came of it. */
  | Readonly<{ kind: "NO_USABLE_ANSWER" }>
  /**
   * Nothing is known to be wrong with the AIs: tried again soon, and the page goes on saying what it said. `ours`: the site itself failed;
   * else the debate's own check still runs.
   */
  | Readonly<{ kind: "LATER"; ours: boolean }>
  /** The end-of-debate check marked it: a person on the team must read it, once its owner asks for that. */
  | Readonly<{ kind: "NEEDS_TEAM"; reviewOrigin: number }>
  | Readonly<{ kind: "ENDED"; reason: "REFUSED"; statement: PublicationRefusalStatement; refused: readonly RefusedKind[] }>
  | Readonly<{ kind: "ENDED"; reason: "ANSWER_CHANGED" | "PEN_NAME_CHANGED" | "REMOVED" | "NOT_ALLOWED" }>
  /** The person stopped it, or a condition ended it, while the checks ran: the database has already written which. */
  | Readonly<{ kind: "NOT_TAKEN" }>;

export const PUBLISH_REQUEST_DEFAULTS = Object.freeze({
  /** How often the sweep looks by itself; a press wakes it at once. */
  everyMs: 15_000,
  /** How many requests one server works on side by side. Their calls still go one at a time through each gate. */
  atOnce: 3,
  listedPerLook: 20, settledPerLook: 200,
  /** A claim's length, and how often a working try prolongs it. */
  claimSeconds: 120, holdEveryMs: 30_000,
  /** A try that ended with nothing to say lets go of its claim after this. */
  letGoSeconds: 30,
  /** The site's own failures in a row after which the page no longer says that the debate is being checked, and the team is told. */
  ownFailuresTold: 3,
  /** The tries in which an AI answered and nothing usable came of it, after which the request ends: as many as the older wait makes. */
  uselessAnswersMost: PUBLISH_WAIT_DEFAULTS.maxTries
});

/** The team's alarms: a request that ended because no AI's answer could be used, and one the site itself keeps failing. */
export const PUBLISH_REQUEST_NOT_CHECKED = "PUBLISH_REQUEST_NOT_CHECKED" as const;
export const PUBLISH_REQUEST_STUCK = "PUBLISH_REQUEST_STUCK" as const;

/** What a try works with beside its request: whether it is still its own, and the check answers it may keep. */
export type PublishTryHands = Readonly<{
  /** False once the person stopped the request, it ended, or another server took it: nothing more is sent to any AI. */
  stillMine(): boolean;
  /** The calls an earlier try had allowed, and where a newly allowed one goes, written at once. */
  allowedBefore: ReadonlySet<string>;
  allowed(key: string): void;
  keepPassed(key: string): Promise<void>;
}>;

export type PublishRequestSweepDeps = Readonly<{
  requests: Pick<PostgresPublishRequestRepository, "settle" | "readDue" | "takeTry" | "holdTry" | "keepChecks" | "record">;
  publishOne: (request: PublishRequestTry, hands: PublishTryHands) => Promise<RequestedPublishOutcome>;
  /** Whether this server may start work now (the release that serves the site). Absent: always. */
  current?: () => boolean;
  log?: (event: string, detail: Readonly<Record<string, unknown>>) => void;
  /** Where the team hears of what does not mend by itself (packages/kernel teamAlarm). Codes and ids only. */
  tellTeam?: (alarm: string, facts: Readonly<Record<string, TeamAlarmFact>>) => void;
  defaults?: Partial<typeof PUBLISH_REQUEST_DEFAULTS>;
}>;

export type PublishRequestSweep = Readonly<{
  /** Look now: after a press, and at every tick. Cheap when nothing is due. Never rejects. */
  wake(): void;
  /** When every look and try started so far has ended. */
  idle(): Promise<void>;
}>;

export function createPublishRequestSweep(deps: PublishRequestSweepDeps): PublishRequestSweep {
  const limits = { ...PUBLISH_REQUEST_DEFAULTS, ...deps.defaults };
  const log = (event: string, detail: Readonly<Record<string, unknown>>): void => { try { deps.log?.(event, detail); } catch { /* A failing log sink costs nothing. */ } };
  const tellTeam = (alarm: string, facts: Readonly<Record<string, TeamAlarmFact>>): void => { try { deps.tellTeam?.(alarm, facts); } catch { /* A failing alarm ends no request. */ } };
  const codeOf = (error: unknown): string => error instanceof Error ? error.name : "UNTYPED";
  const trying = new Map<string, Promise<void>>();
  /** The site's own failures in a row, by request; a restart counts them afresh. */
  const ownFailures = new Map<string, number>();
  let looking: Promise<void> | null = null;
  let again = false;

  /** One try from its claim to its record. True when it was taken, so a next look may find more. */
  async function tryOne(runId: string): Promise<boolean> {
    const taken = await deps.requests.takeTry(runId, limits.claimSeconds);
    if (taken === null) return false;
    let mine = true;
    const holding = setInterval(() => {
      deps.requests.holdTry(runId, taken.claimId, limits.claimSeconds).then((held) => { if (!held) mine = false; }, () => undefined);
    }, limits.holdEveryMs);
    holding.unref();
    const passedCalls = new Set(taken.passedCalls);
    // The kept answers are written one after another, so an older set never lands on a newer one.
    let writing: Promise<unknown> = Promise.resolve();
    const keep = (passedCopyDigest: string | null): Promise<void> => {
      const calls = passedCopyDigest === null ? [...passedCalls] : [];
      const written = writing.then(() => deps.requests.keepChecks(runId, taken.claimId, { passedCopyDigest, passedCalls: calls }));
      writing = written.catch((error: unknown) => { log("PUBLISH_REQUEST_ANSWER_NOT_KEPT", { runId, code: codeOf(error) }); });
      return written.then((kept) => { if (!kept) mine = false; });
    };
    let outcome: RequestedPublishOutcome;
    try {
      outcome = await deps.publishOne(taken, Object.freeze({
        stillMine: () => mine,
        allowedBefore: new Set(taken.passedCalls),
        allowed: (key: string) => { passedCalls.add(key); void keep(null).catch(() => undefined); },
        keepPassed: keep
      }));
    } catch (error) {
      log("PUBLISH_REQUEST_NOT_FINISHED", { runId, code: codeOf(error) });
      outcome = Object.freeze({ kind: "LATER" as const, ours: true });
    } finally {
      clearInterval(holding);
    }
    await writing;
    const failed = outcome.kind === "LATER" && outcome.ours ? (ownFailures.get(runId) ?? 0) + 1 : 0;
    if (failed === 0) ownFailures.delete(runId); else ownFailures.set(runId, failed);
    const result = recordOf(outcome, { ...taken, ownFailures: failed }, limits);
    log("PUBLISH_REQUEST_TRIED", { runId, outcome: outcome.kind, tries: taken.tries, ...(outcome.kind === "ENDED" ? { reason: outcome.reason } : {}) });
    if (result === null) {
      if (outcome.kind === "LATER") await deps.requests.holdTry(runId, taken.claimId, limits.letGoSeconds);
      return true;
    }
    const recorded = await deps.requests.record(runId, taken.claimId, result);
    if (recorded === "RECORDED" && result.stage === "ENDED" && result.reason === "NOT_CHECKED") {
      tellTeam(PUBLISH_REQUEST_NOT_CHECKED, { runId, tries: taken.uselessAnswers + 1 });
    }
    if (recorded === "RECORDED" && result.stage === "WAITING_FOR_SITE" && failed === limits.ownFailuresTold) {
      tellTeam(PUBLISH_REQUEST_STUCK, { runId, tries: taken.tries });
    }
    return true;
  }

  function start(runId: string): void {
    const work = tryOne(runId).catch((error: unknown) => {
      log("PUBLISH_REQUEST_NOT_FINISHED", { runId, code: codeOf(error) });
      return false;
    }).then((taken) => {
      trying.delete(runId);
      // Only after a try that was taken, which has moved its own next one: a database that fails is asked again by the clock, not in a circle.
      if (taken) wake();
    });
    trying.set(runId, work);
  }

  async function look(): Promise<void> {
    do {
      again = false;
      try {
        await deps.requests.settle(limits.settledPerLook);
        for (const runId of await deps.requests.readDue(limits.listedPerLook)) {
          if (trying.size >= limits.atOnce) break;
          if (!trying.has(runId)) start(runId);
        }
      } catch (error) {
        log("PUBLISH_REQUEST_LOOK_FAILED", { code: codeOf(error) });
      }
    } while (again && deps.current?.() !== false);
  }

  function wake(): void {
    if (deps.current?.() === false) return;
    if (looking !== null) { again = true; return; }
    looking = look().finally(() => { looking = null; });
  }

  return Object.freeze({
    wake,
    async idle() {
      while (looking !== null || trying.size > 0) await Promise.all([looking, ...trying.values()]);
    }
  });
}

/** What a try writes at its end; null: nothing, because it published, was not its own any more, or is tried again soon with nothing to say. */
function recordOf(outcome: RequestedPublishOutcome, tried: PublishRequestTry & Readonly<{ ownFailures: number }>,
  limits: Pick<typeof PUBLISH_REQUEST_DEFAULTS, "ownFailuresTold" | "uselessAnswersMost">): PublishRequestResult | null {
  switch (outcome.kind) {
    case "WAITING_FOR_AIS": return Object.freeze({ stage: "WAITING_FOR_AIS" as const });
    case "NO_USABLE_ANSWER": return tried.uselessAnswers + 1 >= limits.uselessAnswersMost ? Object.freeze({ stage: "ENDED" as const, reason: "NOT_CHECKED" as const })
      : Object.freeze({ stage: "CHECKING" as const });
    case "LATER": return outcome.ours ? (tried.ownFailures >= limits.ownFailuresTold ? Object.freeze({ stage: "WAITING_FOR_SITE" as const }) : null)
      // The debate's own check has not answered in all this time: its AIs are what is missing.
      : tried.tries >= limits.ownFailuresTold ? Object.freeze({ stage: "WAITING_FOR_AIS" as const }) : null;
    case "NEEDS_TEAM": return Object.freeze({ stage: "NEEDS_TEAM" as const, reviewOrigin: outcome.reviewOrigin });
    case "ENDED": return outcome.reason === "REFUSED"
      ? Object.freeze({ stage: "ENDED" as const, reason: outcome.reason, statement: outcome.statement,
        refusal: tried.refusedBefore !== null ? null : Object.freeze({ refused: outcome.refused, copyDigest: tried.publicCopyDigest, askedAt: tried.askedAt }) })
      : Object.freeze({ stage: "ENDED" as const, reason: outcome.reason });
    case "PUBLISHED": case "NOT_TAKEN": return null;
    default: return exhaustive(outcome);
  }
}
