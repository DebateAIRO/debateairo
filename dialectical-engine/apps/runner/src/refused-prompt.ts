// apps/runner/src/refused-prompt.ts
/**
 * A PROMPT OUR OWN CHECK REFUSED IS KEPT WITH THE DEBATE (migration 0252's identity.refused_prompt).
 *
 * Plain words: when one of our own checks refuses a prompt before it is sent (the passage record's swap at the bottom of every call,
 * the gateway's frame door, its sent form with the page references, its input line), the prompt as it was handed to that check is
 * sealed under the debate's own key and stored beside the debate's other deletable content, with the refusal's code and the call-site
 * key. It can hold page texts, so it never goes into the AI call records; it goes when the debate's page texts go and when the
 * debate is deleted. The first five of a run keep the prompt, later ones only the code and the key, and past 200 nothing: the room
 * is asked first, so a prompt is sealed and sent only when it would be kept.
 *
 * Keeping it never fails the call: whatever goes wrong here is one content-free line with its code, and the refusal goes on exactly
 * as it would have. The sealed value is `{ form, messages, built? }`: the packet the check was handed (BUILT, or RECORDED when it was
 * the recorded form that names passages by reference) and, for a recorded one, the packet as the step built it.
 */
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import {
  PostgresRunFailureRepository, REFUSED_PROMPT_CARRIER, encryptAttestedLeasedContentForRun, prepareLeasedContentEncryptionForRun
} from "@debateai/db";
import { PROMPT_CHECK_REFUSALS, type PromptPacket, type ProviderCallRequest, type ProviderRefusedPromptRecord } from "@debateai/providers";
import { logCodeOf } from "./failure-site.js";

const CALL_SITE_KEY = /^[\x21-\x7e]{1,200}$/u;

function tell(line: Readonly<Record<string, unknown>>): void {
  try {
    console.warn(JSON.stringify({ kind: "DEBATEAI_REFUSED_PROMPT", ...line }));
  } catch {
    // The line never changes the call.
  }
}

/**
 * Seals and stores one refused prompt. Never rejects. Answers the row's own id when a row was written (STORED with the prompt, or
 * COUNTED without it), else null.
 */
export async function keepRefusedPrompt(pool: Pool, input: Readonly<{
  runId: string; callSiteKey: string; code: string; refused: PromptPacket; built: PromptPacket | null;
}>): Promise<string | null> {
  // Only a refusal of our own prompt checks is kept; any other code (a step's own throw) keeps nothing and says nothing.
  if (!PROMPT_CHECK_REFUSALS.has(input.code)) return null;
  const line = { runId: input.runId, code: input.code, callSiteKey: CALL_SITE_KEY.test(input.callSiteKey) ? input.callSiteKey : null };
  if (!CALL_SITE_KEY.test(input.callSiteKey)) {
    tell({ event: "NOT_KEPT", ...line, reason: "UNNAMED" });
    return null;
  }
  try {
    const repository = new PostgresRunFailureRepository(pool);
    // Asked first: past five only the code and the call are kept, and past 200 nothing, so no prompt is sealed and sent for nothing.
    const room = await repository.refusedPromptRoom(input.runId);
    if (room === "FULL" || room === "NOT_LIVE") {
      tell({ event: room, ...line });
      return null;
    }
    if (room === "COUNT") {
      const counted = await repository.recordRefusedPrompt({ runId: input.runId, promptId: randomUUID(), code: input.code,
        callSiteKey: input.callSiteKey, sealed: null });
      tell({ event: counted.outcome, ...line, refusalNo: counted.refusalNo });
      return counted.promptId;
    }
    const leased = await prepareLeasedContentEncryptionForRun(pool, input.runId);
    try {
      const promptId = randomUUID();
      const sealed = encryptAttestedLeasedContentForRun(leased, REFUSED_PROMPT_CARRIER, promptId, {
        form: input.built === null ? "BUILT" : "RECORDED",
        messages: input.refused.messages,
        ...(input.built === null ? {} : { built: input.built.messages })
      });
      if (sealed === null) {
        tell({ event: "NOT_KEPT", ...line, reason: "ENCRYPTION_REQUIRED" });
        return null;
      }
      const kept = await repository.recordRefusedPrompt({
        runId: input.runId, promptId, code: input.code, callSiteKey: input.callSiteKey, sealed
      });
      tell({ event: kept.outcome, ...line, refusalNo: kept.refusalNo });
      return kept.promptId;
    } finally {
      await leased.close();
    }
  } catch (error) {
    tell({ event: "NOT_KEPT", ...line, reason: logCodeOf(error) });
    return null;
  }
}

/**
 * One call's refused prompts: `keep` stores one (never rejects), and `kept` is the id of the first one this call stored, which the
 * call's failure then names (failure-site.ts `markRefusedPrompt`). A call with no run keeps nothing.
 */
export type RefusedPromptNotes = Readonly<{
  keep: (code: string, refused: PromptPacket, built: PromptPacket | null) => Promise<void>;
  kept: () => string | null;
}>;

export function refusedPromptNotes(pool: Pool, request: Pick<ProviderCallRequest, "runId" | "callSiteKey">): RefusedPromptNotes {
  let kept: string | null = null;
  return Object.freeze({
    keep: async (code: string, refused: PromptPacket, built: PromptPacket | null): Promise<void> => {
      if (request.runId === null) return;
      const promptId = await keepRefusedPrompt(pool, { runId: request.runId, callSiteKey: request.callSiteKey, code, refused, built });
      if (promptId !== null && kept === null) kept = promptId;
    },
    kept: () => kept
  });
}

/** The gateway's seam (packages/providers `refusedPromptRecord`): a refused packet other than the one the step built names that one too. */
export function refusedPromptRecordOf(notes: RefusedPromptNotes, built: PromptPacket): ProviderRefusedPromptRecord {
  return Object.freeze({
    keep: (refused) => notes.keep(refused.code, refused.packet, refused.packet === built ? null : built)
  });
}
