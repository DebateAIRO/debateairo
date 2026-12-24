import { ContractHttpError, PUBLISH_ALREADY_PUBLIC, PUBLISH_CONFIRMATION_EXPIRED, PUBLISH_VERSION_CHANGED, type ContractClient, type PublicationRefusalStatement } from "@debateai/contract";
import { signInHasEnded } from "../signInEnded.js";

/*
 * Publishing a debate, as every page that offers it presses it: the owner's own debate page, the older debate page's Visibility card and
 * the security check's way back from a sign-in provider. The press is the publish route as it is (a step-up grant, and the warning's
 * acknowledgement, which the contract client sends); the site keeps the press and finishes it by
 * itself (its checks, its waits and the publish), so the answer is that it was kept, or one of the outcomes below: each says what stands in
 * the way of keeping it. The outcomes of the checks themselves come in the press's own answer only from an API that ran them inside it.
 * Each page says the outcome in its own words.
 */

export type PublishVisibility = Readonly<{ state: "PRIVATE" | "PUBLISHED"; public_ref: string | null }>;

export type PublishOutcome =
  | Readonly<{ kind: "PUBLISHED"; visibility: PublishVisibility }>
  /** Kept (202): nothing is public yet, and the debate goes public by itself when its checks pass. */
  | Readonly<{ kind: "WAITING" }>
  /** The publication check refused or doubted it (409 with its statement): it stays private. */
  | Readonly<{ kind: "REFUSED"; statement: PublicationRefusalStatement }>
  /** The end-of-debate check flagged it: a member of the team must approve it first (409). */
  | Readonly<{ kind: "APPROVAL_REQUIRED" }>
  /** The end-of-debate check removed the debate (410). */
  | Readonly<{ kind: "REMOVED" }>
  /** A check could not run (503): nothing was published. */
  | Readonly<{ kind: "CHECK_UNAVAILABLE" }>
  /** Publishing itself is not set up on this server (503 PUBLICATION_UNAVAILABLE): nothing was published. */
  | Readonly<{ kind: "PUBLISHING_UNAVAILABLE" }>
  /** The person's publish attempts are used up for now (429): nothing was kept. `retryAfterMs`: when the next one may come, when the answer says. */
  | Readonly<{ kind: "LIMIT"; retryAfterMs: number | null }>
  /** The security confirmation ran out or was spent before the press (409): nothing was kept. */
  | Readonly<{ kind: "CONFIRMATION_EXPIRED" }>
  /** The debate is public (409). */
  | Readonly<{ kind: "ALREADY_PUBLIC" }>
  /** The press was for a cleaned version that is no longer the one the person said yes to (409): nothing was kept. */
  | Readonly<{ kind: "VERSION_CHANGED" }>
  /** A dig, which is never published (409). */
  | Readonly<{ kind: "DIG" }>
  /** The person deleted this debate, here or on another page (409): it stays private and is being destroyed. */
  | Readonly<{ kind: "DELETED" }>
  /** The person's sign-in ended, said before the route's own work: nothing was checked or published. */
  | Readonly<{ kind: "SIGNED_OUT" }>
  /**
   * Any other refusal of the request (a 4xx). The route answers 404 alike for a grant it did not accept, a debate that is not the
   * person's, and a debate that is ALREADY public (it never publishes twice), so this alone does not say the debate is private.
   */
  | Readonly<{ kind: "UNAUTHORIZED" }>
  /** No answer, an unreadable one, or a server fault: whether anything changed is not known. */
  | Readonly<{ kind: "UNKNOWN" }>;

export type PublishFailure = Exclude<PublishOutcome, Readonly<{ kind: "PUBLISHED" }> | Readonly<{ kind: "WAITING" }>>;

/** What a failed publish press means, from the route's answer. */
export function publishFailureOf(failure: unknown): PublishFailure {
  if (!(failure instanceof ContractHttpError)) return { kind: "UNKNOWN" };
  if (failure.serverCode === "DEBATE_REMOVED_BY_CHECK") return { kind: "REMOVED" };
  if (failure.serverCode === "PUBLICATION_APPROVAL_REQUIRED") return { kind: "APPROVAL_REQUIRED" };
  if (signInHasEnded(failure)) return { kind: "SIGNED_OUT" };
  if (failure.statement !== null) return { kind: "REFUSED", statement: failure.statement };
  if (failure.serverCode === "PUBLICATION_CHECK_UNAVAILABLE") return { kind: "CHECK_UNAVAILABLE" };
  if (failure.serverCode === "PUBLICATION_UNAVAILABLE") return { kind: "PUBLISHING_UNAVAILABLE" };
  if (failure.serverCode === "DIG_NOT_PUBLISHABLE") return { kind: "DIG" };
  if (failure.status === 429 || failure.serverCode === "ADMISSION_RATE_LIMITED") return { kind: "LIMIT", retryAfterMs: failure.retryAfterMs };
  if (failure.serverCode === PUBLISH_CONFIRMATION_EXPIRED) return { kind: "CONFIRMATION_EXPIRED" };
  if (failure.serverCode === PUBLISH_ALREADY_PUBLIC) return { kind: "ALREADY_PUBLIC" };
  if (failure.serverCode === PUBLISH_VERSION_CHANGED) return { kind: "VERSION_CHANGED" };
  if (failure.serverCode === "DEBATE_DELETED") return { kind: "DELETED" };
  if (failure.status >= 400 && failure.status < 500) return { kind: "UNAUTHORIZED" };
  return { kind: "UNKNOWN" };
}

/** Presses Publish with a step-up grant for this debate; never throws. `cleanedVersion`: the contract's `cleaned_version`. */
export async function publishDebate(client: Pick<ContractClient, "publishRun">, runId: string, grantToken: string, cleanedVersion?: string | null): Promise<PublishOutcome> {
  try {
    const answer = await (cleanedVersion === undefined ? client.publishRun(runId, grantToken) : client.publishRun(runId, grantToken, cleanedVersion));
    return answer.state === "WAITING_FOR_CHECKS" ? { kind: "WAITING" } : { kind: "PUBLISHED", visibility: answer };
  } catch (failure) {
    return publishFailureOf(failure);
  }
}
