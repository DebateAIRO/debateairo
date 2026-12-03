import { ContractHttpError, type ContractClient, type PublicationRefusalStatement } from "@debateai/contract";

/*
 * Publishing a debate, as every page that offers it presses it: the owner's own debate page, the older debate page's Visibility card and
 * the security check's way back from a sign-in provider. The press is the publish route as it is (a step-up grant, and the warning's
 * acknowledgement, which the contract client sends); the route runs the end-of-debate check and the publication check inside the one
 * request, so its answer is final: published, or one of the outcomes below. Each page says the outcome in its own words.
 */

export type PublishVisibility = Readonly<{ state: "PRIVATE" | "PUBLISHED"; public_ref: string | null }>;

export type PublishOutcome =
  | Readonly<{ kind: "PUBLISHED"; visibility: PublishVisibility }>
  /** The publication check refused or doubted it (409 with its statement): it stays private. */
  | Readonly<{ kind: "REFUSED"; statement: PublicationRefusalStatement }>
  /** The end-of-debate check flagged it: a member of the team must approve it first (409). */
  | Readonly<{ kind: "APPROVAL_REQUIRED" }>
  /** The end-of-debate check removed the debate (410). */
  | Readonly<{ kind: "REMOVED" }>
  /** A check could not run (503): nothing was published. */
  | Readonly<{ kind: "CHECK_UNAVAILABLE" }>
  /** The person's publish attempts are used up for now (429): nothing was checked. */
  | Readonly<{ kind: "LIMIT" }>
  /** A dig, which is never published (409). */
  | Readonly<{ kind: "DIG" }>
  /** Any other refusal of the request (a 4xx: the grant was not accepted, the debate is not theirs). */
  | Readonly<{ kind: "UNAUTHORIZED" }>
  /** No answer, an unreadable one, or a server fault: whether anything changed is not known. */
  | Readonly<{ kind: "UNKNOWN" }>;

export type PublishFailure = Exclude<PublishOutcome, Readonly<{ kind: "PUBLISHED" }>>;

/** What a failed publish press means, from the route's answer. */
export function publishFailureOf(failure: unknown): PublishFailure {
  if (!(failure instanceof ContractHttpError)) return { kind: "UNKNOWN" };
  if (failure.serverCode === "DEBATE_REMOVED_BY_CHECK") return { kind: "REMOVED" };
  if (failure.serverCode === "PUBLICATION_APPROVAL_REQUIRED") return { kind: "APPROVAL_REQUIRED" };
  if (failure.statement !== null) return { kind: "REFUSED", statement: failure.statement };
  if (failure.serverCode === "PUBLICATION_CHECK_UNAVAILABLE") return { kind: "CHECK_UNAVAILABLE" };
  if (failure.serverCode === "DIG_NOT_PUBLISHABLE") return { kind: "DIG" };
  if (failure.status === 429 || failure.serverCode === "ADMISSION_RATE_LIMITED") return { kind: "LIMIT" };
  if (failure.status >= 400 && failure.status < 500) return { kind: "UNAUTHORIZED" };
  return { kind: "UNKNOWN" };
}

/** Presses Publish with a step-up grant for this debate; never throws. */
export async function publishDebate(client: Pick<ContractClient, "publishRun">, runId: string, grantToken: string): Promise<PublishOutcome> {
  try {
    return { kind: "PUBLISHED", visibility: await client.publishRun(runId, grantToken) };
  } catch (failure) {
    return publishFailureOf(failure);
  }
}

/*
 * The way back from a sign-in provider's security check: the provider sends the person to the account's security page, which finishes
 * the publish there. A press that started on the owner's own debate page leaves its address here, for that tab only, so the way back
 * leads to the same page. Only the page's address is kept (never the proof), and nothing else reads it.
 */
const RETURN_KEY = "debateai.publishReturn";

export function rememberPublishReturn(runId: string, path: string): void {
  try {
    window.sessionStorage.setItem(RETURN_KEY, JSON.stringify({ runId, path }));
  } catch {
    // Without the tab's storage the way back is the older debate page, as before.
  }
}

/** The page a publish of this debate started from, when it was the owner's own debate page; null otherwise. */
export function publishReturnPath(runId: string): string | null {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(RETURN_KEY) ?? "null") as unknown;
    if (typeof kept !== "object" || kept === null) return null;
    const { runId: keptRun, path } = kept as Record<string, unknown>;
    return keptRun === runId && typeof path === "string" && path.startsWith("/v4/debate/") ? path : null;
  } catch {
    return null;
  }
}

/** The debate page the way back leads to: the owner's own debate page when the press started there, else the older page. */
export function publishReturnHref(runId: string): string {
  return publishReturnPath(runId) ?? `/debate/${runId}`;
}
