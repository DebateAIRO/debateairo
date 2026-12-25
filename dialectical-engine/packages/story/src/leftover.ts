import { z } from "zod";
import { wholeText } from "@debateai/contract";
import { processTalkIssues } from "@debateai/kernel";
import {
  ANTHROPIC_TOKEN_COUNT, buildFramedRepairPrompt, rememberingAcceptedReply, schemaFailureLocator, type FramedMaterialField, type ModelReplyFacts,
  type PromptContract, type PromptPacket, type ProviderCallRequest, type RejectedProviderContent, type SentPacketCount
} from "@debateai/providers";
import type { EndGameCall } from "./end-game.js";
import { framedWith, orNull, readReply } from "./end-game-reply.js";
import { STRICT_FORM_LINE } from "./investigation-report.js";
import { storyFailureCause } from "./loop.js";
import type { StoryRoleMaker } from "./writer.js";

/**
 * ONE THING THE DEBATE LEFT OPEN IS ARGUED (design 2026-12-22, part 5), just before the answer is written: one AI says what the answer should
 * do about it, then another AI answers (of another company; in a debate on one company's AIs, another of its models), whatever the first one
 * said ("nothing needs to change" is a proposal too). Which points are argued, by which AIs and what the notebook says of them afterwards is
 * the caller's.
 */

/** The two calls' names; the leftover's number, from 1, follows. The dispatcher reads neither as a point's exchange: nothing here grades. */
export const LEFTOVER_ATTACK_CALL_SITE_PREFIX = "LEFTOVER:ATTACK:";
export const LEFTOVER_REPLY_CALL_SITE_PREFIX = "LEFTOVER:REPLY:";
/** Each member of both forms; a longer one is asked again, never cut. */
const LEFTOVER_MEMBER_MAX_CHARS = 1_000;

/* ----------------------------------------------------------------- the words */

// L26, OWNER WORDING — APPROVED 23 Dec 2026; not sealed yet.
const ATTACK_INSTRUCTION = "Below are a point a debate left open for the answer a person asked for, and what the debate settled around it. Say what "
  + "the answer should do about this point for this person, and why: where there are two choices, which is better; where something is missing, "
  + "what belongs there; where there is a fix or an example, what to take from it. Give the exact change it makes to the answer, with its amounts "
  + "where it has them. If nothing needs to change, say so.";
const ATTACK_FORM = [STRICT_FORM_LINE, "{ \"change\": string | null, \"why\": non-empty string }",
  "change is the part of the answer that changes, as the person should read it after the change, an item with an amount written \"name: amount\"; "
  + "null when nothing needs to change. why is one or two plain sentences. Each stays under 1,000 characters. Write in the question's language."
].join("\n");
// L27, OWNER WORDING — APPROVED 23 Dec 2026; not sealed yet.
const REPLY_INSTRUCTION = "Below are a point a debate left open for the answer a person asked for, what the debate settled around it, and another "
  + "AI's proposal for it. Say whether the proposal is right for this person. Give the part of the answer it is about as it should now stand, with "
  + "its amounts where it has them. Say plainly whether you take the proposal, and if not, why.";
const REPLY_FORM = [STRICT_FORM_LINE, "{ \"agrees\": true | false, \"answer_now\": non-empty string, \"why\": non-empty string }",
  "agrees is true only when you take the proposal as it stands, also when it is that nothing needs to change; when you would change any part of it, "
  + "agrees is false. answer_now is the part of the answer the proposal is about, as the person should now read it, an item with an amount written "
  + "\"name: amount\"; when nothing changes, it says so in one line. why is one or two plain sentences. Each stays under 1,000 characters. Write in "
  + "the question's language."
].join("\n");

export const LEFTOVER_ATTACK_CONTRACT_ID = "leftover.attack.v1" as const;
export const LEFTOVER_REPLY_CONTRACT_ID = "leftover.reply.v1" as const;
export const LEFTOVER_ATTACK_PROMPT_CONTRACT: PromptContract = Object.freeze({ contractId: LEFTOVER_ATTACK_CONTRACT_ID, instruction: ATTACK_INSTRUCTION,
  answerForm: ATTACK_FORM });
export const LEFTOVER_REPLY_PROMPT_CONTRACT: PromptContract = Object.freeze({ contractId: LEFTOVER_REPLY_CONTRACT_ID, instruction: REPLY_INSTRUCTION,
  answerForm: REPLY_FORM });
/** Stage 2's two, in the order the engine seal will append them. Not sealed yet: no code calls them, and a sealed text can never be corrected. */
export const LEFTOVER_SEALED_CONTRACTS: readonly PromptContract[] = Object.freeze([LEFTOVER_ATTACK_PROMPT_CONTRACT, LEFTOVER_REPLY_PROMPT_CONTRACT]);

/* ----------------------------------------------------------------- the replies */

const said = wholeText.max(LEFTOVER_MEMBER_MAX_CHARS);
export const LeftoverAttackReplySchema = z.object({ change: orNull(said), why: said }).strict();
export const LeftoverReplyReplySchema = z.object({ agrees: z.boolean(), answer_now: said, why: said }).strict();
type AttackReply = z.infer<typeof LeftoverAttackReplySchema>;
type ReplyReply = z.infer<typeof LeftoverReplyReplySchema>;

/** Every text of both replies: a person may read each of them, so the caller builds `languageCheck` over these. */
export const LEFTOVER_PROSE = Object.freeze(["change", "why", "answer_now"] as const);

/* ----------------------------------------------------------------- the two calls */

/**
 * `material`: the question, `wanted`, `open_point`, `settled_so_far` and, where it has one, `example`; `closing`: what stands after them on
 * both calls. The reply reads the first AI's words between the two, in `proposal`.
 */
export type LeftoverCall = Readonly<{
  /** The leftover's number, from 1. */
  n: number;
  attacker: StoryRoleMaker; replier: StoryRoleMaker; material: readonly FramedMaterialField[]; closing: readonly FramedMaterialField[];
}> & Pick<EndGameCall, "runId" | "contractHash" | "send" | "guard" | "languageCheck" | "randomBytes" | "endsCopy" | "log">
  & Readonly<{ subjectItemId: string; bound: ProviderCallRequest["bound"] }>;

/** `change`: the first AI's, null when it would change nothing; `answerNow`: what the second says the answer should now hold. */
export type LeftoverArgued = Readonly<{ argument: string; reply: string; agrees: boolean; change: string | null; answerNow: string }>;

/** Throws what the call throws; null when its reply was taken and does not read. */
async function ask<T>(call: LeftoverCall, input: Readonly<{ prefix: string; maker: StoryRoleMaker; contract: PromptContract;
  own: readonly FramedMaterialField[]; schema: z.ZodType<T> }>): Promise<T | null> {
  const question = call.material.find((field) => field.name === "question")?.content;
  const read = (content: string, reply: ModelReplyFacts | undefined) => readReply(content, reply, input.schema,
    (value) => processTalkIssues(value, LEFTOVER_PROSE, question), call.languageCheck, (value) => value);
  const framed = framedWith(call, input.contract, [...call.material, ...input.own, ...call.closing]);
  const reading = rememberingAcceptedReply((content, reply) => read(content, reply).classification);
  const result = await call.send(input.maker, Object.freeze({
    runId: call.runId, subjectItemId: call.subjectItemId, callSiteKey: `${input.prefix}${String(call.n)}`, role: "JUDGE", lane: "served",
    preferredResponseFormat: "json_object", bound: call.bound, contractHash: call.contractHash, providerRef: input.maker.providerRef,
    packet: framed.packet, sentInputTokensBelow: ANTHROPIC_TOKEN_COUNT.line, classifyContent: reading.classifyContent,
    buildRepairPacket: (rejected: RejectedProviderContent): PromptPacket => buildFramedRepairPrompt(framed, schemaFailureLocator(rejected)),
    vendorPacketOf: (recorded: PromptPacket, count?: SentPacketCount) => call.guard(recorded, count)
  } satisfies ProviderCallRequest));
  return read(result.content, reading.acceptedAs(result.content).reply).value;
}

/**
 * One leftover: the attack, then always the reply. Null: it was not argued (a refusal, a failure, a ceiling, of either call), which costs the
 * answer nothing. A stop that ends this copy of the run (`endsCopy`) leaves as it came. Logs ids, the number and codes only.
 */
export async function argueLeftover(call: LeftoverCall): Promise<LeftoverArgued | null> {
  let step: "ATTACK" | "REPLY" = "ATTACK";
  const notArgued = (reason: string): null => {
    try {
      call.log("LEFTOVER_NOT_ARGUED", { runId: call.runId, n: call.n, step, reason });
    } catch {
      // A failing log sink never costs the run its answer.
    }
    return null;
  };
  try {
    const attack = await ask<AttackReply>(call, { prefix: LEFTOVER_ATTACK_CALL_SITE_PREFIX, maker: call.attacker, contract: LEFTOVER_ATTACK_PROMPT_CONTRACT,
      own: [], schema: LeftoverAttackReplySchema });
    if (attack === null) return notArgued("UNREADABLE");
    step = "REPLY";
    const reply = await ask<ReplyReply>(call, { prefix: LEFTOVER_REPLY_CALL_SITE_PREFIX, maker: call.replier, contract: LEFTOVER_REPLY_PROMPT_CONTRACT,
      // The first AI's own two members, so "nothing needs to change" is told as its null.
      own: [Object.freeze({ name: "proposal", content: JSON.stringify({ change: attack.change, why: attack.why }) })], schema: LeftoverReplyReplySchema });
    if (reply === null) return notArgued("UNREADABLE");
    return Object.freeze({ argument: attack.change === null ? attack.why : `${attack.why} — ${attack.change}`, reply: `${reply.answer_now} — ${reply.why}`,
      agrees: reply.agrees, change: attack.change, answerNow: reply.answer_now });
  } catch (error) {
    if (call.endsCopy(error)) throw error;
    return notArgued(storyFailureCause(error));
  }
}
