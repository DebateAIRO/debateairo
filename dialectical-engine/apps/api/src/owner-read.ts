import {
  AnswerSchema, AnswerStorySchema, AnswerDisclosureSchema, ExecutionLedgerDigestSchema,
  InspectionSchema, NodeSchema, RunProjectionSchema,
  type Answer, type AnswerStory, type AnswerDisclosure, type ExecutionLedgerDigest,
  type Inspection, type Node, type RunProjection, type Session
} from "@debateai/contract";
import type { RunOwnershipAccess } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { STORY_UNREADABLE, answerCarriesStoryLabel, buildAnswerStory, deriveStoryStatus } from "@debateai/story";
import { apiOperationalErrorDiagnostic, type ApiOptions } from "./index.js";
import { OPEN_SYNTHESIS_ANSWER_ACCESS } from "./synthesis-check/hold.js";

export type OwnerReadDeps = Pick<ApiOptions, "application" | "stories" | "disclosures" | "storyClock" | "synthesisAnswerAccess" | "privateCopy">;
type LogContext = Readonly<{ requestId: string; route: string }>;

/**
 * 0269: a dig of a private copy that a review hid (made on a part the public page no longer shows) is served by no direct read of its run
 * while it is hidden: its run, its answer and what hangs on them read as not found. It comes back when the part is put back, and it is
 * deleted with its copy as before. Only while the site offers copies.
 */
export async function hiddenByReview(d: Pick<OwnerReadDeps, "privateCopy">, runId: string): Promise<boolean> {
  if (d.privateCopy === undefined || !d.privateCopy.offered) return false;
  return (await d.privateCopy.digOfRun(runId))?.hidden_by_review === true;
}

async function answerIsShown(d: OwnerReadDeps, answer: Pick<Answer, "run_ref" | "answer_id" | "answer_version">): Promise<boolean> {
  if (await hiddenByReview(d, answer.run_ref)) return false;
  return (await (d.synthesisAnswerAccess ?? OPEN_SYNTHESIS_ANSWER_ACCESS).stateOf({
    runId: answer.run_ref, answerId: answer.answer_id, answerVersion: answer.answer_version
  })) === "SHOW";
}

/**
 * Whether the answer is the caller's and shown to them now, for a route keyed by an answer id that serves no answer of its own: its run
 * neither held nor removed by the end check, nor a dig a review hid.
 */
export async function ownerAnswerShown(
  d: OwnerReadDeps, answerId: string, session: Session, ownership: RunOwnershipAccess
): Promise<boolean> {
  const answer = await d.application.readAnswer(answerId, session, undefined, ownership);
  return answer !== null && await answerIsShown(d, answer);
}

export function ownerSession(ownerRef: string, sessionId: string): Session {
  return Object.freeze({
    asker_id: `owner:${ownerRef}`,
    session_id: sessionId,
    caller_scope: "ASKER" as const,
    ownership_provenance: "server_session" as const,
    provisional_identity_model: false as const
  });
}

/**
 * S01: the end check's removal destroys a debate's keys in the same tick, so from then on the debate's own reads fail
 * as erased content. For its page that is "not found", on which the page takes the removal notice, never a server
 * failure. An erased read of a debate the check did not remove still fails as before.
 */
export async function unlessRemovedByCheck<T>(
  d: Pick<OwnerReadDeps, "synthesisAnswerAccess">, runId: string, read: () => Promise<T | null>
): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED"
      && await (d.synthesisAnswerAccess ?? OPEN_SYNTHESIS_ANSWER_ACCESS).stateOf({ runId }) === "REMOVED") return null;
    throw error;
  }
}

export async function readOwnerRun(
  d: OwnerReadDeps, runId: string, session: Session, ownership: RunOwnershipAccess
): Promise<RunProjection | null> {
  const run = await unlessRemovedByCheck(d, runId, () => d.application.readRun(runId, session, ownership));
  if (run === null || await hiddenByReview(d, runId)) return null;
  const state = await (d.synthesisAnswerAccess ?? OPEN_SYNTHESIS_ANSWER_ACCESS).stateOf({ runId });
  if (state === "REMOVED") return null;
  return RunProjectionSchema.parse(state === "HELD" ? { ...run, synthesis_check: "CHECKING" } : run);
}

/**
 * The debate the caller's own read of `askedId` (GET /v1/runs/{id}) serves now, or null when it serves none: asked through the read's own
 * decisions, the hidden dig first, then the newest run the id stands for, then the read itself, so that whatever makes the read refuse
 * refuses here at the same moment. A debate whose content is erased is none; a decision that cannot be made throws.
 */
export async function servedOwnerRun(
  d: OwnerReadDeps, askedId: string, resolved: (id: string) => Promise<string>, session: Session, ownership: RunOwnershipAccess
): Promise<string | null> {
  if (await hiddenByReview(d, askedId)) return null;
  const runId = await resolved(askedId);
  try {
    return await readOwnerRun(d, runId, session, ownership) === null ? null : runId.toLowerCase();
  } catch (error) {
    if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return null;
    throw error;
  }
}

export async function readOwnerRunAnswer(
  d: OwnerReadDeps, runId: string, session: Session, ownership: RunOwnershipAccess
): Promise<Answer | null> {
  const answer = await unlessRemovedByCheck(d, runId, () => d.application.readRunAnswer(runId, session, ownership));
  return answer === null || !await answerIsShown(d, answer) ? null : AnswerSchema.parse(answer);
}

export async function readOwnerAnswer(
  d: OwnerReadDeps, answerId: string, version: number | undefined, session: Session, ownership: RunOwnershipAccess
): Promise<Answer | null> {
  const answer = await d.application.readAnswer(answerId, session, version, ownership);
  return answer === null || !await answerIsShown(d, answer) ? null : AnswerSchema.parse(answer);
}

export async function readOwnerInspection(
  d: OwnerReadDeps, answerId: string, version: number | undefined, session: Session, ownership: RunOwnershipAccess
): Promise<Inspection | null> {
  if (d.synthesisAnswerAccess !== undefined || d.privateCopy !== undefined) {
    const answer = await d.application.readAnswer(answerId, session, version, ownership);
    if (answer === null || !await answerIsShown(d, answer)) return null;
  }
  const inspection = await d.application.readInspection(answerId, session, version, ownership);
  return inspection === null ? null : InspectionSchema.parse(inspection);
}

export async function readOwnerLedgerDigest(
  d: OwnerReadDeps, answerId: string, session: Session, ownership: RunOwnershipAccess
): Promise<ExecutionLedgerDigest | null> {
  if (d.synthesisAnswerAccess !== undefined || d.privateCopy !== undefined) {
    const answer = await d.application.readAnswer(answerId, session, undefined, ownership);
    if (answer === null || !await answerIsShown(d, answer)) return null;
  }
  const digest = await d.application.readLedgerDigest(answerId, session, ownership);
  return digest === null ? null : ExecutionLedgerDigestSchema.parse(digest);
}

export async function readOwnerStory(
  d: OwnerReadDeps, answerId: string, session: Session, ownership: RunOwnershipAccess,
  logContext?: LogContext
): Promise<AnswerStory | null> {
  const stories = d.stories;
  if (stories === undefined) return null;
  const answer = await d.application.readAnswer(answerId, session, undefined, ownership);
  if (answer === null) return null;
  if (!await answerIsShown(d, answer)) return null;
  let body: AnswerStory;
  try {
    const stored = await stories.readStory({
      answerId: answer.answer_id,
      answerVersion: answer.answer_version,
      ownership
    });
    const floor = stored === null && answer.verdict_state === null && d.disclosures !== undefined
      ? await d.disclosures.readFloor({ answerId: answer.answer_id, ownership })
      : null;
    const anchor = stored === null
      ? await stories.readStoryAnchor({ answerId: answer.answer_id, ownership })
      : null;
    // 0242: a story whose writers all failed on our side is late, not lost; a read of that state that fails reads as not late.
    const late = stored === null && stories.readStoryLate !== undefined
      ? await stories.readStoryLate({ answerId: answer.answer_id, runId: answer.run_ref, ownership }).catch(() => null)
      : null;
    const derived = deriveStoryStatus({
      late,
      stored,
      answerHasVerdict: answerCarriesStoryLabel({
        verdictState: answer.verdict_state,
        floorVerdictState: floor?.verdict_state ?? null
      }),
      answerCreatedAt: anchor?.storedAt ?? new Date(answer.relevant_as_of),
      now: d.storyClock?.() ?? new Date()
    });
    body = AnswerStorySchema.parse(buildAnswerStory({
      answerId: answer.answer_id,
      answerVersion: stored?.answerVersion ?? anchor?.answerVersion ?? answer.answer_version,
      stored,
      derived
    }));
  } catch (error) {
    console.error(JSON.stringify(Object.freeze({
      event: "api.story.unreadable",
      ...(logContext === undefined ? {} : { requestId: logContext.requestId, route: logContext.route }),
      diagnostic: apiOperationalErrorDiagnostic(error)
    })));
    body = AnswerStorySchema.parse(buildAnswerStory({
      answerId: answer.answer_id,
      answerVersion: answer.answer_version,
      stored: null,
      derived: STORY_UNREADABLE
    }));
  }
  return body;
}

export async function readOwnerDisclosure(
  d: OwnerReadDeps, answerId: string, session: Session, ownership: RunOwnershipAccess,
  logContext?: LogContext
): Promise<AnswerDisclosure | null> {
  const disclosures = d.disclosures;
  if (disclosures === undefined) return null;
  const answer = await d.application.readAnswer(answerId, session, undefined, ownership);
  if (answer === null) return null;
  if (!await answerIsShown(d, answer)) return null;
  let disclosure: AnswerDisclosure | null;
  try {
    const read = await disclosures.readDisclosure({ answerId: answer.answer_id, ownership });
    disclosure = read === null ? null : AnswerDisclosureSchema.parse(read);
  } catch (error) {
    const corruptRecord = (error instanceof TypedDomainError && error.code === "SERVE_DISCLOSURE_ROW_INVALID")
      || (error instanceof Error && error.name === "ZodError");
    if (!corruptRecord) throw error;
    console.error(JSON.stringify(Object.freeze({
      event: "api.disclosure.unreadable",
      ...(logContext === undefined ? {} : { requestId: logContext.requestId, route: logContext.route }),
      diagnostic: apiOperationalErrorDiagnostic(error)
    })));
    disclosure = null;
  }
  return disclosure;
}

export async function readOwnerNode(
  d: OwnerReadDeps, answerId: string, nodeId: string, session: Session, ownership: RunOwnershipAccess
): Promise<Node | null> {
  if ((d.synthesisAnswerAccess !== undefined || d.privateCopy?.offered === true) && !await ownerAnswerShown(d, answerId, session, ownership)) return null;
  const node = await d.application.readNode(answerId, nodeId, session, ownership);
  return node === null ? null : NodeSchema.parse(node);
}
