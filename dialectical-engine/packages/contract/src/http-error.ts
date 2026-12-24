import type { PublicationRefusalStatement } from "./index.js";
import type { QuestionNotStarted } from "./question-check.js";

export type ContractErrorCode =
  | "SESSION_REQUIRED"
  | "RATE_LIMITED"
  | "NOT_FOUND"
  | "MALFORMED_REQUEST"
  | "UNPROCESSABLE"
  | "FORBIDDEN"
  | "SERVER_FAILURE"
  | "NETWORK_FAILURE"
  | "INVALID_RESPONSE";

/**
 * The server's code for "a newer release made this" (side-by-side uploads spec 2026-10-21 §5, §6; plan C14). It lives
 * here, beside the error class, and not beside its schema in index.ts: the website's note about a newer version is on
 * every page and needs only this word, and reading it from index.ts sent every page all of that file's schemas (phone
 * loading, 7 Dec 2026). index.ts exports it as before.
 */
export const MADE_BY_NEWER_RELEASE = "MADE_BY_NEWER_RELEASE" as const;

/** What a 422 ASK_ALREADY_WAITING says about the person's waiting run. */
export type ContractWaitingRefusal = Readonly<{ runRef: string; waitsUntil: string; waitsFor?: "OWN_DEBATES" }>;

export class ContractHttpError extends Error {
  constructor(
    readonly code: ContractErrorCode,
    readonly status: number,
    message: string,
    readonly serverCode: string | null = null,
    readonly statement: PublicationRefusalStatement | null = null,
    /**
     * Budget spec §2.7: set only for 422 ASK_ALREADY_WAITING whose body parses
     * as `AskAlreadyWaitingSchema`: the waiting run and its expected start (no
     * figure), and `waitsFor` when that start waits on the person's own running
     * debates rather than a reset (final review Part 1b, Important 1). The ask
     * page shows sentence D with that time when its room re-read fails.
     */
    readonly waiting: ContractWaitingRefusal | null = null,
    /**
     * Live run events (2026-10-11): how long the server asked the caller to wait (its
     * `Retry-After`, in milliseconds), or null when it named no time. Set on any refused
     * response that carries the header — the admission gate's 429 always does.
     */
    readonly retryAfterMs: number | null = null,
    readonly questionNotStarted: QuestionNotStarted | null = null,
    /**
     * A new passkey (0201): set only for 409 PASSKEY_NOT_YET_TRUSTED whose body parses as `PasskeyNotYetTrustedSchema`, the
     * time from which that passkey confirms the action (at a confirmation's beginning, the soonest of the account's).
     */
    readonly passkeyTrustedFrom: string | null = null,
    /** Which of the linked cards of a refused dig is not free, by its place on the page; null when the refusal names none. */
    readonly takenCard: string | null = null
  ) {
    super(message);
    this.name = "ContractHttpError";
  }
}
