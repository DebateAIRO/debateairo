import { PurposeLinesSchema, type PurposeLines } from "@debateai/contract";
import { CryptoAuthenticationError } from "@debateai/crypto";
import {
  PostgresTreeUpdateRepository, RUN_PURPOSE_LINES_CARRIER, decryptContentForRun, encryptAttestedContentForRun, withRunContentLease, type Pool
} from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";

/**
 * A DEBATE'S STEP-2 LINES (plan 2026-10-31-r22-owner-changes decisions 5 and 29: the clarifying answers, what matters, the angles), at the ask: sealed under the new run's key
 * (0138's identity.run_purpose_lines, bound to the run's id), written once. Every rewrite, answer update and report reads them. A dig has none
 * of its own: it reads its first debate's. The ask stands whatever becomes of them: a debate without its lines still runs, as an old debate.
 */

export interface PurposeLinesPort {
  record(ownerRef: string, runId: string, lines: PurposeLines): Promise<"RECORDED" | "ALREADY" | "NOT_OWNED" | "NOT_SEALED">;
}

export function postgresPurposeLines(pool: Pool): PurposeLinesPort {
  const store = new PostgresTreeUpdateRepository(pool);
  return Object.freeze({
    record: (ownerRef: string, runId: string, lines: PurposeLines) => withRunContentLease(pool, [runId], async () => {
      const sealed = await encryptAttestedContentForRun(pool, runId, RUN_PURPOSE_LINES_CARRIER, runId, lines);
      return sealed === null ? "NOT_SEALED" as const : store.recordPurposeLines(ownerRef, runId, sealed);
    })
  });
}

/**
 * What a read of a debate's lines finds: the lines; null when none were stored; "UNREADABLE" when they could not be read now (the database,
 * the lease or the key store failed: a later read may succeed); "GONE" when they cannot come back.
 */
export type OpenedPurposeLines = PurposeLines | null | "UNREADABLE" | "GONE";

/** A stored value no later read opens: it does not authenticate under its key (damaged or wrongly bound), or its debate is erased. */
const neverOpens = (error: unknown): boolean => error instanceof CryptoAuthenticationError
  || (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED");

/** A debate's lines opened under its key. Lines that open and do not fit this release's schema are "GONE" too: no later read changes them. */
export async function openPurposeLinesOf(pool: Pool, ownerRef: string, runId: string): Promise<OpenedPurposeLines> {
  try {
    const sealed = await new PostgresTreeUpdateRepository(pool).readPurposeLines(ownerRef, runId);
    if (sealed === null) return null;
    const opened = await withRunContentLease(pool, [runId], () => decryptContentForRun<unknown>(pool, runId, RUN_PURPOSE_LINES_CARRIER, runId, sealed, null));
    const parsed = PurposeLinesSchema.safeParse(opened);
    return parsed.success ? parsed.data : "GONE";
  } catch (error) {
    return neverOpens(error) ? "GONE" : "UNREADABLE";
  }
}

/** Decision 13: a debate's lines, for what a Free debate publishes with its question; null when it has none or they cannot be read. */
export async function readPurposeLinesOf(pool: Pool, ownerRef: string, runId: string): Promise<PurposeLines | null> {
  const lines = await openPurposeLinesOf(pool, ownerRef, runId);
  return typeof lines === "string" ? null : lines;
}

/** Stores the lines; a failure is logged by code and the ask goes on. Never rejects. */
export async function recordPurposeLinesAtAsk(input: Readonly<{ ownerRef: string; runId: string; lines: PurposeLines }>, port: PurposeLinesPort,
  log: (line: string) => void = (line) => console.error(line)): Promise<"RECORDED" | "ALREADY" | "NOT_OWNED" | "NOT_SEALED" | "FAILED"> {
  let outcome: Awaited<ReturnType<PurposeLinesPort["record"]>> | "FAILED";
  try {
    outcome = await port.record(input.ownerRef, input.runId, input.lines);
  } catch {
    outcome = "FAILED";
  }
  if (outcome !== "RECORDED" && outcome !== "ALREADY") log(JSON.stringify({ kind: "DEBATEAI_PURPOSE_LINES", code: `PURPOSE_LINES_${outcome}` }));
  return outcome;
}

/**
 * The text the question check reads (the question, then each stored line it does not already say). V4 start step, Task 48: it lives in
 * the contract beside `purposeLinesUnsaid`, so the runner's path planners read the same text; its callers here keep this name.
 */
export { questionWithPurposeLines } from "@debateai/contract";
