import { createHash, randomUUID } from "node:crypto";
import { networkInterfaces } from "node:os";
import { z } from "zod";
import {
  THINKING_LEVEL_DEFAULT_ONLY, TypedDomainError, isDebateRole, lengthCallStepOf, teamAlarm, type DebateRole, type ProviderCallAdmission, type RefusalIssue
} from "@debateai/kernel";
import { assertFramedPrompt, buildFramedPatchPrompt, buildFramedReAskWithOwnReply, fullReAskHandsBack, sharedFirstChatMessages } from "./prompt-frame.js";
import { PATCH_KEY_NOT_REQUESTED, mergePatchReply, planPatchFollowUp, type PatchFollowUpPlan } from "./patch-follow-up.js";
import { scanPromptTripwires } from "./prompt-tripwire.js";
import {
  ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND,
  ANTHROPIC_MESSAGES_PATH,
  PROVIDER_CONTENT_REFUSED,
  PROVIDER_PACKET_UNSUPPORTED,
  PROVIDER_REPLY_UNSUPPORTED,
  ANTHROPIC_DOSSIER_FIRST_SYSTEM,
  anthropicMessagesRequestBody,
  anthropicMessagesRequestHeaders,
  assertAnthropicCredentialShape,
  isAnthropicHostPairing,
  isAnthropicThinkingControl,
  readAnthropicMessagesReply
} from "./anthropic-messages.js";
import { PREVIEW_LATER_PROVIDER_REFS, PREVIEW_MODEL_ROWS, PREVIEW_RETIRED_PROVIDER_REFS, openAiDatedName, openAiRequiredMembers, previewModelRowForEndpoint, previewOutputTokensMember, previewPromptCacheFormFits, previewSamplingMembers, type PreviewPromptCacheForm } from "./preview-models.js";
import { promptCacheVariants } from "./prompt-cache.js";
import { ProviderSentBilledFailure, ProviderUnbilledRefusal } from "./unbilled-refusal.js";
import { PROMPT_CHECK_REFUSALS, PROVIDER_SENT_INPUT_OVER_LIMIT, assertSentForm, packetWithPageTexts } from "./sent-form.js";
import { ANTHROPIC_TOKEN_COUNT, type SentPacketCount, type TokenCounter } from "./anthropic-token-count.js";
import { contentRepairsOf, type ModelJsonRepair, type ModelReplyFacts } from "./model-json.js";
import { replyWordCount } from "./reply-words.js";
import { replyFailureClassOf, type ReplyFailureClass } from "./reply-fixer.js";
import { contentFollowUpReasonOf } from "./content-follow-up.js";
import { refusalIssuesOfRefusal, refusalNamesOf } from "./refusal-record.js";
import { withKeepUntakenMark } from "./kept-answer-mark.js";
import { withAskBeforeSendingAgain } from "./send-again-mark.js";

// T9 (goal 232-235): SYNTHESIZER and EVALUATOR are NAMED PROVIDER ROLES,
// not organ aliases. A debater's model may hold either role; the CALL is
// fresh-context, and the ledger records which role made it under its own
// name rather than under COMPOSER/CONFORMANCE, which mean other things.
export const MODEL_ROLES = [
  "JUDGE", "COMPOSER", "CONFORMANCE", "CLASSIFIER", "SYNTHESIZER", "EVALUATOR"
] as const;
export type TypedRole = typeof MODEL_ROLES[number];
/**
 * `story` (verdict story, spec §8): the post-settle storyteller and checker
 * calls. The runner's gateway pairs it with the `STORY:` call-site namespace,
 * and a story call spends the story's own allowance, never the run's. A lane is
 * never persisted: `migrations/0015_s12.sql`'s `lane` CHECK belongs to
 * `scorecard.routing_decision`, the settlement router's own record.
 */
export type Lane = "served" | "uniform-panel" | "critic-exempt" | "evaluator" | "story";

export interface CallBound {
  readonly maxAttempts: number;
  readonly tokenCeiling: number;
  readonly deadlineMs: number;
}

export interface PromptPacket {
  readonly messages: readonly {
    readonly role: "system" | "user" | "assistant";
    readonly content: string;
  }[];
}

/**
 * `jsonRepair` (story format robustness, 2026-10-12): the one repair the tolerant decode
 * (`decodeModelJson`) needed before the content passed its checks, so repairs can be counted.
 * Absent for content that was strict JSON, and for every classifier that does not use the decode.
 *
 * LG-A (INTERFACE §2.2): `jsonRepairs` is every repair in order, present only when there were two or more (read it
 * with `contentRepairsOf`). `failureClass` is set by a classifier that knows its refusal's class (`ReplyFailureClass`).
 *
 * `sitePays` is set by a step whose refusal is our own fault and not the AI's: the attempt is charged as every other, and the site takes the
 * charge over (`ProviderCostEnvelopeSeam.recordCall`).
 */
export type ContentClassification =
  | { readonly parseStatus: "PARSED"; readonly parseError: null; readonly jsonRepair?: ModelJsonRepair;
      readonly jsonRepairs?: readonly ModelJsonRepair[] }
  | { readonly parseStatus: "PARSE_FAILED" | "SCHEMA_FAILED"; readonly parseError: string;
      readonly failureClass?: ReplyFailureClass; readonly sitePays?: true };

const sitePaysFor = (classified: Readonly<{ parseStatus: string; sitePays?: true }>): boolean => classified.sitePays === true;

/**
 * Refused-repair salvage (2026-10-16, A1): a STRUCTURE reply A1 rescued in code (`structureSalvageFor`,
 * ./structure-repair.ts): the content the step's own check accepted and that check's classification, A1's drops named on it.
 */
export type StructureSalvaged = Readonly<{ content: string; classification: ContentClassification }>;

/**
 * How the SAME AI is asked again about a reply to the original question whose form code could not mend (class STRUCTURE),
 * planned in code from that reply (./structure-repair.ts `structureFollowUpFor`). PATCH asks only the members the step still
 * refuses on the object code's salvage read from the reply (`plan`) and merges the answer into that object; FULL re-asks the
 * whole answer with the plain words for a reply that could not be read at all (the answer writer's and checker's own).
 */
export type StructureFollowUp =
  | Readonly<{ form: "PATCH"; plan: PatchFollowUpPlan }>
  | Readonly<{ form: "FULL" }>;

/**
 * Set ONLY by `withStructureRepair` (./structure-repair.ts `structureFollowUpsFor`), never by a step: what the gateway needs
 * to ask the same AI again about a reply of class STRUCTURE before the copy call is asked. `patchPlan` reads a reply to the
 * original question in code and plans the short follow-up on what it read, or answers null. `fullReAsk` names the full
 * re-ask packet for a reply the step's own re-ask would not describe (an answer writer's or checker's reply that could not
 * be read at all), or answers null: the step's own `buildRepairPacket` then asks. Neither sends anything; a throw is no plan.
 */
export type StructureFollowUps = Readonly<{
  patchPlan: (content: string, reply: ModelReplyFacts) => PatchFollowUpPlan | null;
  fullReAsk: (rejected: RejectedProviderContent) => PromptPacket | null;
}>;

/**
 * W10/1 (`board/W10-call-budget-truthfulness.md`, audit
 * `audits/token-budget-reasoning.md`): the OpenAI-compatible completion that
 * was cut off at `max_tokens` reports it, and until this row existed nobody
 * read it. A truncated body fails the contract classifier exactly as bad JSON
 * does, so the two were recorded under one name and a length failure looked
 * like a model that cannot follow a schema.
 */
export const PROVIDER_FINISH_REASON_LENGTH = "length" as const;
export const PROVIDER_CONTENT_LENGTH_EXCEEDED = "LENGTH_EXCEEDED" as const;

/**
 * Model scorecard §2.2 (rulings R1, R7) — THE TWO WIRE SPELLINGS a connection
 * reads a thinking level from. The target declares which one; the gateway never
 * guesses. `reasoning_effort` is the OpenAI-compatible body member for vendor
 * APIs; `x_thinking_level` is this engine's extension (the `x_` prefix follows
 * `usage.x_cost_usd`), read only by the CLI relays under `acceptance/`.
 */
export const THINKING_PARAMETERS = ["reasoning_effort", "x_thinking_level"] as const;
export type ThinkingParameter = typeof THINKING_PARAMETERS[number];

/** A vendor level name is ONE lower-case code token: never a flag, never prose. */
export const THINKING_LEVEL_TOKEN = /^[a-z][a-z0-9_-]{0,31}$/u;

/**
 * Model scorecard — the typed refusals of the thinking level, the context
 * window and a subscription's usage cap. Each is deterministic, so none is
 * retried (see the short-circuit list and the cap stop in `call`).
 *  · The level and window refusals reach the caller UNWRAPPED: they are the
 *    engine's own refusals, never a transport failure, so they never move a
 *    seat to its backup (ruling R4).
 *  · The usage cap reaches the caller as today's `ProviderCallFailedError`, with
 *    the cap as its `cause` (pre-flight ruling F11): every caller that halts a
 *    member on a relay failure keeps doing so, and the seat caller reads the cap
 *    off `cause` to switch at once (ruling R4).
 */
export const PROVIDER_THINKING_LEVEL_UNSUPPORTED = "PROVIDER_THINKING_LEVEL_UNSUPPORTED" as const;
export const PROVIDER_THINKING_LEVEL_CHANGED = "PROVIDER_THINKING_LEVEL_CHANGED" as const;
export const PROVIDER_CONTEXT_WINDOW_EXCEEDED = "PROVIDER_CONTEXT_WINDOW_EXCEEDED" as const;
export const PROVIDER_USAGE_CAP = "PROVIDER_USAGE_CAP" as const;
/** The relay's own marker on its 429 (`acceptance/relay-core.ts`), carried in `x_cli_relay_error`. */
export const CLI_RELAY_USAGE_CAP = "CLI_RELAY_USAGE_CAP" as const;
/** The relay's markers on its 413 and 400 refusals (A8), carried in `x_cli_relay_error` (R1, pre-flight fix F1). */
export const CLI_RELAY_CONTEXT_WINDOW_EXCEEDED = "CLI_RELAY_CONTEXT_WINDOW_EXCEEDED" as const;
export const CLI_RELAY_THINKING_LEVEL_UNSUPPORTED = "CLI_RELAY_THINKING_LEVEL_UNSUPPORTED" as const;

/**
 * How a provider's content was REFUSED. `LENGTH_EXCEEDED` is its own member and
 * is never collapsed into `PARSE_FAILED`.
 *
 * It is deliberately NOT a `raw_artifact.parse_status` value: that column's
 * CHECK constraint seals four names (`migrations/0004_s04.sql:14-21`) and the
 * erasure-redaction constraint pins their `parse_error` pairs
 * (`migrations/0040_account_erasure.sql:338-340`). Widening the column is a
 * migration this ticket does not own, so the truncation travels on the typed
 * refusal and in the artifact's unconstrained `metadata.finish_reason`.
 */
export type ProviderContentRejectionStatus =
  | "PARSE_FAILED"
  | "SCHEMA_FAILED"
  | typeof PROVIDER_CONTENT_LENGTH_EXCEEDED;

export interface RejectedProviderContent {
  readonly rawText: string;
  readonly parseStatus: ProviderContentRejectionStatus;
  readonly parseError: string;
  /** LG-A (L33): set only on a routed call's rejection, so the step's own repair packet says in plain words what is missing. */
  readonly failureClass?: ReplyFailureClass;
}

export type ProviderReplyRecord = Readonly<{
  store: (artifactId: string, rawText: string) => Promise<string>;
  refOf: (artifactId: string) => string;
}>;

/** 0254: a prompt one of this gateway's own checks refused before anything was sent or recorded, handed to the caller to keep. */
export type ProviderRefusedPrompt = Readonly<{ code: string; callSiteKey: string; packet: PromptPacket }>;
export type ProviderRefusedPromptRecord = Readonly<{ keep: (refused: ProviderRefusedPrompt) => Promise<void> }>;

export interface ProviderCallRequest {
  readonly runId: string | null;
  readonly subjectItemId: string;
  readonly callSiteKey: string;
  readonly role: TypedRole;
  readonly lane: Lane;
  readonly bound: CallBound;
  readonly contractHash: string;
  readonly providerRef: string;
  /**
   * The packet as RECORDED (`persistCallPrompt`, `inputHash`) and replayed. With `vendorPacketOf` it is the reference
   * form: each web page named by its reference, never its text. Every repair packet (the patch follow-up, the full
   * re-ask) is built from it, so it is the reference form too.
   */
  readonly packet: PromptPacket;
  /**
   * W3-0 (Perplexity plan 2026-10-30; the owner's privacy rows): makes the packet as SENT from a packet as recorded,
   * putting the page texts in (`packetWithPageTexts`, ./sent-form.ts). Called for EVERY attempt's packet (the original,
   * the patch follow-up, the full re-ask, a length retry), just before that attempt is sized and sent, and checked
   * (`assertSentForm`): only material may change, and the door passes again with the same fence, canary and contract.
   * The sent form is never recorded, logged or held in an error: the prompt record and `inputHash` keep the recorded
   * form, while the body, its byte cap, the money projection, the declared window and `sentInputTokensBelow` all measure
   * the sent one. A throw (a page whose text was wiped, a guard of the caller's) refuses the attempt before anything is
   * sent or recorded and passes through untouched. Absent: the recorded packet is sent, byte for byte as before. Never
   * sent itself. `count`, always passed by this gateway: the vendor's own count of a packet as this call sends it, or null when
   * none can be had, so a caller's guard that estimates can ask it before refusing (`underLineByCount`).
   */
  readonly vendorPacketOf?: (recorded: PromptPacket, count?: SentPacketCount) => PromptPacket | Promise<PromptPacket>;
  /**
   * R22 (plan 2026-10-31 decisions 6, 7): a call whose reply copies page passages (the web readers). The call records are
   * append-only and replayed, so the reply never enters them: `store` keeps the vendor's whole body in its own wiped store
   * BEFORE the attempt's artifact row and answers what that row records instead (`webReplyTextRef`). The parse error detail
   * is recorded as null (it can quote the reply). A follow-up handing the reply back names it the same way (`refOf`), and
   * the structure-repair call carries the same seam. Absent: the reply is recorded as it came.
   */
  readonly replyRecord?: ProviderReplyRecord;
  /**
   * 0254: told of a prompt one of this gateway's own checks refused before anything was sent or recorded (the frame's door on the
   * packet, the sent form with its page references and its door, the call's input line), with the refusal's typed code and the packet
   * the check was handed, so the caller can keep it sealed with the debate (never in the call records: it can hold page texts).
   * Awaited before the refusal passes on; whatever it does or throws, the same refusal passes on unchanged. Never sent, never
   * recorded. Absent: nothing is kept, as before.
   */
  readonly refusedPromptRecord?: ProviderRefusedPromptRecord;
  /**
   * F5: the packet's first this many material fields are the same bytes, under the same fence, on several calls of one
   * closing: on the Anthropic wire they go first, with the one cache mark, so a call with another instruction reads them from
   * the cache (anthropic-messages.ts). Ignored on every other wire. Never sent, never recorded. Absent: today's form.
   */
  readonly sharedFirstFieldCount?: number;
  /**
   * The one material field that several calls of a debate carry as the same bytes, under the same fence (an arguing call's
   * `sources`): on every wire it goes first, before the instruction, so a call with another instruction or another position
   * reads it from the vendor's cache (anthropic-messages.ts; `sharedFirstChatMessages` on the other wires). Never recorded:
   * the packet as built is. Absent: today's form.
   */
  readonly sharedFirstFieldName?: string;
  /**
   * W3-0: the input tokens every sent form of this call stays below (reader 1's Haiku line, 100,000), by the window count
   * (`estimateWindowTokens`) or, where the gateway has the vendor's own count (`countInputTokens`), by that count whenever the
   * estimate is near or over the line. The first packet over it is refused before anything is sent or recorded (PROVIDER_SENT_INPUT_OVER_LIMIT);
   * a repair packet over it is not sent (the patch gives way to the full re-ask, a later attempt ends the call as the
   * declared window does). Absent: no such line. Never sent.
   */
  readonly sentInputTokensBelow?: number;
  readonly preferredResponseFormat?: "json_object";
  /**
   * `reply` (story format robustness, 2026-10-12): how this reply ended, so a classifier can refuse to
   * repair an answer cut off at its token ceiling. Always passed by this gateway; a classifier that
   * gets none must treat the ending as unknown.
   */
  readonly classifyContent?: (content: string, reply?: ModelReplyFacts) => ContentClassification;
  readonly buildRepairPacket?: (rejected: RejectedProviderContent) => PromptPacket;
  /**
   * L4-F8: re-evaluated before EVERY attempt, so a run-wide model-attempt ceiling checked once
   * by the caller cannot be overshot by the gateway's own retry/repair loop. It throws to refuse;
   * the refusal propagates untouched and no ledger row is written for the refused attempt.
   * May be asynchronous: the shipped composition consults the run's pinned ceiling in the
   * database (DL4-F3).
   */
  readonly assertAttemptAllowed?: () => void | Promise<void>;
  /**
   * The caller's own money check for EVERY attempt of this call, with what the attempt will send: its key and maker, the bytes
   * of the body about to go and its max_tokens. Asked right before the money seam's own decision (`costEnvelope.assertCallAllowed`)
   * on the same facts. A closing admits each call against its plan's reserve before it hands it here; this lets it admit each
   * send inside the call too (a repair, a length retry), so a second send is covered by the reserve or refused before it
   * leaves. It throws to refuse; the refusal leaves the call untouched and no ledger row is written for the attempt it refused,
   * exactly as `assertAttemptAllowed`. The structure-repair call carries it to the repair model's send. Absent: no such check.
   * Never sent.
   */
  readonly admitAttempt?: (attempt: AttemptProjection) => void | Promise<void>;
  /** Set only by a process that may be asked to end (`ProviderSendWatch`). Absent: every send leaves, and none is cut. Never sent. */
  readonly sendWatch?: ProviderSendWatch;
  /**
   * Preview retry fix, option B (spec 2026-10-11 §1.1): how many POSTs THIS gateway call may send, at
   * most `bound.maxAttempts`. `bound.maxAttempts` stays the step's lifetime allowance, which the
   * counting gateway turns into what is left (`remaining`), so the two limits never meet in one
   * number. The preview's call policy sets 1 (its storyteller's repair call: 2); absent means
   * `bound.maxAttempts`, which is hosted and local byte for byte. A positive whole number.
   */
  readonly maxAttemptsThisCall?: number;
  /**
   * All-steps format robustness (2026-10-12): true when the POSTs of THIS call after its first may be spent only on a
   * reply this call's classifier refused (a repair packet, or a length retry): a transport failure (a timeout, a vendor
   * error, the gate's refusal, billed or not) ends the call after its row, as a one-POST call would. Set only by the
   * preview's call policy for a structured step's one repair try, so its one 60-second resend after an unbilled refusal
   * stays the one resend. Absent: every failure may use the call's attempts, which is hosted and local byte for byte.
   * Never sent.
   */
  readonly retryOnlyAfterContentRejection?: boolean;
  /**
   * True when somebody else is asked as soon as THIS call cannot be delivered or answered: the preview's call policy then sends it
   * once, with no resend after an unbilled refusal and no wait for a busy model. Only a reply its classifier refused still gets the
   * step's repair. Set by the runner on a check asked of another company's AI (apps/runner/src/other-company-checkers.ts), so one
   * check never adds two undelivered calls to that company's gate. Absent: the policy's one resend. Never sent.
   */
  readonly singleSend?: true;
  /**
   * True when a call its gate proves undelivered must not go out again by itself: the call policy resends it after no such refusal (a
   * busy model keeps its wait and its resend), and no later try of this call follows an unbilled refusal. Set by the runner on a check
   * in a one-company debate (apps/runner/src/own-company-checks.ts), which decides itself what is asked next. Absent: as today. Never sent.
   */
  readonly undeliveredOnce?: true;
  /**
   * LG-A (spec 2026-10-15, L32, L33; INTERFACE §2.4-§2.5): set ONLY by `withStructureRepair` (./structure-repair.ts), never
   * by a step. A routed call sends at most 2 POSTs (R22: a judge call's full re-ask after its patch is a third,
   * `fullReAskAfterPatch`). A refused reply's class decides the follow-up to the same AI while a send is left: CONTENT gets
   * one PATCH, or a full re-ask when no member can be named; EMPTY a full re-ask; CUT_OFF today's length retry; STRUCTURE
   * (its form broken, code's salvage could not mend it) the PATCH on the object code read from it
   * (`structureFollowUps.patchPlan`), else the full re-ask. Every follow-up states in plain words what is missing
   * (`machine_rejection_reason`) and starts with the first POST's bytes, so the vendor's cache is read. On a call that may
   * send at least twice, a reply whose form is still broken with nothing better from the same AI ends the call with
   * ProviderStructureUnrepairedError (the wrapper then sends the structure-repair call, which copies the best reply the call
   * has); a call that may send once ends refused, as before. Absent: today's loop, byte for byte. Never sent.
   */
  readonly structureRepairRouted?: boolean;
  /**
   * R22 (owner ruling 2026-10-29, "Allow 3 sends"): set ONLY by the preview's call policy, for a judge call
   * (`withPreviewProviderCallPolicy`). A routed call (`structureRepairRouted`) whose SECOND POST was the short patch
   * follow-up may send a third, the step's full re-ask, so the owner's slip-recovery order runs whole: code salvage, the
   * short follow-up, one full re-ask. Still within `bound.maxAttempts` (on the preview the counting gateway's
   * `remaining`), and each POST passes `assertAttemptAllowed` and the money envelope before it is sent, as every POST
   * does. Absent: L33's 2 POSTs in all, byte for byte. Never sent.
   */
  readonly fullReAskAfterPatch?: boolean;
  /**
   * Set ONLY by `withStructureRepair` (./structure-repair.ts), never by a step, on a routed call: how a reply of class
   * STRUCTURE is followed up by the same AI (`StructureFollowUps`). Absent: a STRUCTURE reply gets the step's own full
   * re-ask while a send is left. Never sent.
   */
  readonly structureFollowUps?: StructureFollowUps;
  /**
   * Set ONLY by the preview's call policy (`withPreviewProviderCallPolicy`), on a routed call that may send a follow-up: the
   * one resend of a follow-up the gate proved unbilled, made INSIDE the call, so the call's first send is never paid twice.
   * Given the refusal, it waits as the policy waits before any resend (the cool-off, the busy model's turn) and resolves to
   * the reporter of the resend's outcome (null: the vendor answered; else what ended it, or that it was never sent), or to
   * null when no resend may be sent. Absent: a follow-up refused unbilled ends the call, as today. Never sent.
   */
  readonly followUpResend?: (refusal: unknown) => Promise<((outcome: unknown) => void) | null>;
  /**
   * Refused-repair salvage (2026-10-16, A1): set ONLY by `withStructureRepair` (./structure-repair.ts, `structureSalvageFor`),
   * never by a step. On a routed call's first reply of class STRUCTURE, before its artifact is written, A1 reads the reply in
   * code with no call; a reply it rescues is accepted as the original AI's own OK row (no structure-repair call). Null: no
   * rescue, the routed rule goes on. Absent: today's loop, byte for byte. Never sent.
   */
  readonly structureSalvage?: (content: string, reply: ModelReplyFacts | undefined) => StructureSalvaged | null;
  /**
   * Run resilience (spec 2026-10-12, fix (b)): whose attempts the step's allowance counts. "actor" — set only by
   * the preview's call policy (`withPreviewProviderCallPolicy`) — counts the asking maker's own rows
   * (`providerRef`), so each maker that a fallback moves a call to has its own allowance at the call site. Absent
   * means the whole call site, which is hosted and local byte for byte. Never sent.
   */
  readonly attemptScope?: "actor";
  /**
   * Set only by the run's replay book (apps/runner run-replay.ts) for a call made again because our own passage sweep took the
   * saved reply an earlier copy was answered with: the site pays for it (its attempts are waived), so the runner's gateway admits
   * it outside the person's walls and the month pause, and without counting it against the run's own ceilings a second time
   * (`sitePaid` on the run's seam). The call site's allowance, the gates' own limits and the funding admission still apply.
   * Absent: today's admission, byte for byte. Never sent.
   */
  readonly sitePaid?: true;
  /**
   * Set only with `sitePaid`, by the same book: every attempt the run's record held when this copy began. The call site's allowance
   * leaves them out for a site-paid call, so a call made again is not refused because an earlier copy used its tries there; this
   * copy's own tries still count against it, so a loop still stops. Never sent.
   */
  readonly earlierCopyAttemptIds?: readonly string[];
  /**
   * V-28: the money bound for THIS call. Per request and not per gateway,
   * because the price is the target's but the SPEND is the run's, and a gateway
   * is built once per target and then serves every run that reaches it.
   * Absent = no money bound, which is local mode byte-for-byte.
   */
  readonly costEnvelope?: ProviderCostEnvelopeSeam;
  /**
   * Debate shape (controller ruling T12-R0, the owner's "always an answer" rule): money, in micro-units, this call
   * must leave unspent under its phase's ceiling — root 0's worst-case call, named by every map call, so the map can
   * never take the room a started debate needs for its first position. Handed to the money seam with the projection
   * (`assertCallAllowed`), which refuses the call that would cut into it before it is sent. Absent: today's decision,
   * byte for byte. Never sent.
   */
  readonly keepRoomMicros?: number;
  /**
   * Model scorecard §2.2 (rulings R1, R7): the candidate's thinking level, in
   * the connection's own vocabulary. Absent or DEFAULT_ONLY puts nothing on the
   * wire. A level this connection did not declare is refused before the call is
   * sent (PROVIDER_THINKING_LEVEL_UNSUPPORTED) — never run at another level.
   */
  readonly thinkingLevel?: string;
  /**
   * Spec 2026-10-12 §4.4 (the owner's `slip_fix`): the thinking level of this call's REPAIR POSTs (the patch follow-up
   * and the full re-ask), when it differs from `thinkingLevel`. Resolved, like `thinkingLevel`, before anything is
   * sent; absent = every POST of the call runs at `thinkingLevel` (today's behaviour on every lane).
   */
  readonly repairThinkingLevel?: string;
  /**
   * Length guidance L14/L25 (spec 2026-10-15 §3.3): set ONLY by the preview's call policy (withPreviewProviderCallPolicy),
   * never by a caller. When an attempt is cut off at its allowance and the vendor's thinking count is above that
   * allowance minus `answerRoomTokens`, the length retries of this call run at `lowerThinkingLevel` (resolved and refused,
   * like `thinkingLevel`, before anything is sent); null means the call is already at its lowest level. Absent: every
   * length retry runs at `thinkingLevel`, today's behaviour on every lane. Never sent.
   */
  readonly lengthRetry?: Readonly<{ answerRoomTokens: number; lowerThinkingLevel: string | null }>;
  /**
   * Length guidance L29 (spec 2026-10-15 §3.5): this call's request size cap, at most 1 MiB, in place of the module's
   * 256 KiB (MAX_PROVIDER_REQUEST_PACKET_BYTES). Set ONLY by the preview's call policy, only for the four final writers.
   * Absent: today's cap, hosted and local byte for byte. Never sent.
   */
  readonly packetByteCap?: number;
  /**
   * Length guidance L26: this call's largest max_tokens (length retries included), in place of the target's own
   * (`maxOutputTokens`). Set ONLY by the preview's call policy, only for the four final writers. Never sent.
   */
  readonly outputTokenCap?: number;
  /**
   * Model scorecard §2.1 (ruling R5): the debate job this call does, in the
   * scorecard's seven-role vocabulary (`@debateai/kernel` DEBATE_ROLES).
   * RECORDED on every attempt's ledger row, never sent. Optional on the type
   * because the dormant evaluator lane has none; `role` above is the T9
   * provider identity and stays exactly as it is.
   */
  readonly modelRole?: DebateRole;
  /** Model scorecard §2.3: the scorecard candidate holding this seat. Recorded, never sent. */
  readonly candidateId?: string | null;
  /** Model scorecard §2.3: the scorecard version the seat's assignment came from. Recorded, never sent. */
  readonly scorecardVersion?: number | null;
  /**
   * Length guidance (spec 2026-10-15 §3.6; INTERFACE §3.1): the words this call's AI was told to aim at (the sum of the
   * parts for a call told several). Recorded on every attempt's artifact (`raw_artifact.guided_words`) and NEVER sent.
   * Read by one thing only: the preview wrapper's length retry (`previewLengthRetryOf`, owner Q-C5), which sizes the
   * call's L25 answer room from it; nothing checks a reply against it. Absent = no target told (every call without the
   * length row).
   */
  readonly guidedWords?: number;
  /**
   * Length guidance L25 (pre-flight PF-C5.11): the most guided words this call's ONE reply can hold, for a call whose reply
   * holds several told items (a map angles, list, snowball or gap call: `MapStepSpec.replyWordsCeiling`). NEVER sent and never
   * recorded; read only by the preview wrapper's length retry (`previewLengthRetryOf`), which sizes a map call's answer room
   * from it. Absent = no such ceiling (every other call, and the map's merge and choose).
   */
  readonly replyWordsCeiling?: number;
  /**
   * Length guidance L27 (spec 2026-10-15 §3.6, INTERFACE §3.2): counts the words of this call's replies when only a part
   * of the answer is to be counted (LG-D: the storyteller's short version). Absent: `replyWordCount` over the whole reply.
   * Information only: a counter that throws or answers anything but a whole number records null. Never sent.
   */
  readonly actualWordsOf?: (content: string) => number | null;
}

export class ProviderCallFailedError extends TypedDomainError {
  override readonly code = "PROVIDER_CALL_FAILED";
  override readonly cause: unknown;

  constructor(
    cause: unknown,
    readonly attempts: number,
    readonly lastOutcome: "TIMED_OUT" | "FAILED",
    readonly lastLedgerEntryRef: string
  ) {
    super("PROVIDER_CALL_FAILED", "PROVIDER_CALL_FAILED");
    this.name = "ProviderCallFailedError";
    this.cause = cause;
  }
}

/**
 * Engine redesign R1d (spec 2026-10-15 §7.2 item 11 (c); pre-flight PF-D6.5): how a call that ended cut off at its
 * allowance ran out of room — how many of its attempts were cut off (`cutOffs`), and whether the last cut-off ran at the
 * lowest thinking level THIS call can run at (`lastAtLowestLevel`): the length retry's one-level-lower level (LG-B, L25),
 * or the call's own level when it has no lower one (`lengthRetry` absent, or its `lowerThinkingLevel` null). Facts only:
 * the story's backup storyteller reads them (`@debateai/story` backup.ts); nothing decides a retry by them.
 */
export type ProviderOutOfRoomFacts = Readonly<{ cutOffs: number; lastAtLowestLevel: boolean }>;

/**
 * The same AI's follow-up to a reply whose form was broken could not be sent or answered (a transport failure, a timeout,
 * an unbilled refusal after its one resend): its ledger row's outcome and the row. Facts only: the call then went on to
 * the copy of the first reply, and when that did not do either, the refusal carries this beside the unusable reply.
 */
export type ProviderFollowUpFailure = Readonly<{ outcome: "TIMED_OUT" | "FAILED" | "REFUSED"; ledgerEntryRef: string }>;

export class ProviderContentUnacceptedError extends TypedDomainError {
  override readonly code = "PROVIDER_CONTENT_UNACCEPTED";

  constructor(
    readonly attempts: number,
    readonly lastParseStatus: ProviderContentRejectionStatus,
    readonly lastParseError: string,
    readonly lastRawArtifactRef: string,
    readonly lastLedgerEntryRef: string,
    /** R1d: set by the gateway only when the call ended LENGTH_EXCEEDED; null on every other refusal (and every double). */
    readonly outOfRoom: ProviderOutOfRoomFacts | null = null,
    /** Set only when the same AI's follow-up failed and the copy of the first reply did not do either; else null. */
    readonly followUpFailure: ProviderFollowUpFailure | null = null
  ) {
    super("PROVIDER_CONTENT_UNACCEPTED", lastParseError);
    this.name = "ProviderContentUnacceptedError";
  }
}

export const PROVIDER_STRUCTURE_UNREPAIRED = "PROVIDER_STRUCTURE_UNREPAIRED" as const;

/**
 * A routed call that may send at least twice ends with a reply whose form is broken and nothing better from
 * the same AI: its last reply still of class STRUCTURE with no send left, or no follow-up could go out, or the follow-up's
 * reply could not be merged or read (or was empty, or cut off with no send left), or the follow-up's send failed. The gateway
 * ends the call after the last attempt's ledger row; `withStructureRepair` catches it and sends the one structure-repair
 * call, which copies `rejected.rawText`, the best reply the call has: the last reply when it is broken in form (after a
 * merged short follow-up, the object it was merged into), the follow-up's whole answer when it wrote one broken in form,
 * else the first reply. It never leaves the wrapper: when the copy does not do, the wrapper throws today's
 * ProviderContentUnacceptedError built from these same facts. `reply` names who wrote the content (the original AI);
 * `lastRawArtifactRef` and `lastLedgerEntryRef` are the copied reply's, and only the same call's own later sends stand
 * between it and the copy's row, so the copy answers exactly this call (`structureRepairAnsweredSql`). The attempt's ledger
 * rows stay as they were written whatever the repair call does: the repair call's own row is the call's one OK row, so
 * the terminal facts never count a call twice. `attempts`: the call's sends. `repairAttempts`: the follow-ups this call sent
 * since its original packet was last sent (0: none). `followUpFailure`: set when the follow-up's send failed.
 */
export class ProviderStructureUnrepairedError extends TypedDomainError {
  override readonly code = PROVIDER_STRUCTURE_UNREPAIRED;

  constructor(
    readonly rejected: RejectedProviderContent,
    readonly attempts: number,
    readonly lastRawArtifactRef: string,
    readonly lastLedgerEntryRef: string,
    readonly reply: Readonly<Pick<ProviderCallResult, "provider" | "model" | "maker" | "modelVersion" | "thinkingLevel" | "reasoningTokens">>,
    readonly repairAttempts: number = 0,
    readonly followUpFailure: ProviderFollowUpFailure | null = null
  ) {
    super(PROVIDER_STRUCTURE_UNREPAIRED, rejected.parseError);
    this.name = "ProviderStructureUnrepairedError";
  }
}

/**
 * Multi-model preview, PR B: the wire a call went out on. Recorded on the call
 * result and the raw artifact (`raw_artifact.provider` is free text).
 */
export type ProviderWireKind = "openai-compatible-http" | typeof ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND;

export interface ProviderCallResult {
  readonly rawArtifactRef: string;
  readonly ledgerEntryRef: string;
  readonly content: string;
  readonly provider: ProviderWireKind;
  readonly model: string;
  readonly maker: string;
  readonly modelVersion: string;
  /** Model scorecard §2.2: the level the call ran at — the relay's echo, else the level sent, else DEFAULT_ONLY. */
  readonly thinkingLevel?: string;
  /** Model scorecard §2.3: the vendor-reported thinking tokens of the accepted attempt; null when not reported. */
  readonly reasoningTokens?: number | null;
  /**
   * Role rotation (spec 2026-10-11 Part 3): repair packets sent before the accepted reply since the original
   * packet was last sent (0: the accepted reply answered the original packet). A length retry re-sends the
   * original packet, is not a repair, and starts the count again at 0 (Task 12). A gateway or double that
   * builds its own result and leaves it out means 0.
   */
  readonly repairAttempts?: number;
  /**
   * Patch follow-up (owner design, 2026-10-12): the form of the follow-up the accepted reply answered — "PATCH" when
   * it was the short follow-up and `content` is the first reply with the patch merged in, "FULL" when it was the
   * step's full re-ask. Absent when the accepted reply answered the original packet (or a gateway or double builds
   * its own result). STRUCTURE (LG-A) when the structure-repair call put the reply into its form; `content` is that
   * repaired reply and the identity and refs are those of the original AI's last reply, the one copied
   * (ProviderStructureUnrepairedError); `repairAttempts` then counts the copy and the follow-ups sent before it.
   */
  readonly repairForm?: "PATCH" | "FULL" | "STRUCTURE";
  /**
   * Length guidance L27: the accepted attempt's answer tokens (its output minus its thinking; its output when the vendor
   * counted the thinking outside it), its cached input tokens as the vendor reported them, and the words its accepted
   * content holds. Null when not reported or not countable; absent from a gateway or double that builds its own result.
   */
  readonly answerTokens?: number | null;
  readonly cachedInputTokens?: number | null;
  readonly actualWords?: number | null;
}

export interface ProviderGateway {
  call(request: ProviderCallRequest): Promise<ProviderCallResult>;
}

const MAX_PROVIDER_TARGETS = 32;
const MAX_PROVIDER_TARGET_CONFIG_BYTES = 64 * 1024;
/** Model scorecard §2.2: the most level names one connection may declare. */
const MAX_TARGET_THINKING_LEVELS = 16;

export type ProviderDiscoveryTarget = Readonly<{
  providerRef: string;
  maker: string;
  baseUrl: string;
  model: string;
  authorizationHeader?: string;
  /**
   * V-9(2) / task 10b: an absolute path to the vendor's credential FILE, one per
   * vendor per environment. It is the DECLARED form; `resolveProviderTargetCredentials`
   * turns it into `authorizationHeader` in memory and drops the path, so nothing
   * downstream can re-open it and no gateway carries a file name.
   */
  authorizationFile?: string;
  /**
   * V-28: this vendor's price, in USD micro-units per MILLION tokens — the unit
   * every vendor publishes. Integers, because money is never a float, and BOTH
   * sides or neither, because input and output are priced differently and half a
   * price cannot bill a call.
   *
   * Optional here and REQUIRED in hosted mode (`assertHostedProviderTargets`): a
   * local relay or loopback model server costs no money, so demanding a price of
   * it would be an outage rather than a protection.
   */
  inputPriceMicrosPerMillionTokens?: number;
  outputPriceMicrosPerMillionTokens?: number;
  /**
   * Model scorecard §2.2 (ruling R7): how THIS connection carries a thinking
   * level and which levels it can set, in the vendor's own names. Both or
   * neither. A target that declares neither is DEFAULT_ONLY: a request that
   * names a level is refused before it is sent.
   */
  thinkingParameter?: ThinkingParameter;
  thinkingLevels?: readonly string[];
  /**
   * Model scorecard §2.10: this connection's context window in tokens (the pi
   * GLM relay declares 1 000 000). Absent = no pre-send window check.
   */
  contextWindowTokens?: number;
  /**
   * Multi-model preview, PR B: the NATIVE wire this target speaks, taken from
   * its configuredProviderSet register row (never from the target JSON, so the
   * sealed register stays the one authority on which adapter serves a vendor).
   * Absent = the OpenAI-compatible wire, which is every target before this.
   */
  adapterKind?: typeof ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND;
}>;

/**
 * The target's price in the shape `@debateai/budget` charges with, or `null`
 * when the target declares none. One reader, so no call site re-derives the
 * field names or the unit.
 */
export function providerTargetPrice(target: ProviderDiscoveryTarget): Readonly<{
  inputMicrosPerMillionTokens: number;
  outputMicrosPerMillionTokens: number;
}> | null {
  if (target.inputPriceMicrosPerMillionTokens === undefined
    || target.outputPriceMicrosPerMillionTokens === undefined) {
    return null;
  }
  return Object.freeze({
    inputMicrosPerMillionTokens: target.inputPriceMicrosPerMillionTokens,
    outputMicrosPerMillionTokens: target.outputPriceMicrosPerMillionTokens
  });
}

/**
 * Model scorecard §2.2 / §2.10: the target's thinking capability and window in
 * the shape the gateway consumes, so no composition root re-derives the field
 * names. Empty for a target that declares neither.
 */
export type ProviderTargetGatewayControls = Readonly<{
  thinking?: Readonly<{ parameter: ThinkingParameter; levels: readonly string[] }>;
  contextWindowTokens?: number;
  supportsJsonObjectResponse?: boolean;
  adapterKind?: typeof ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND;
}>;

/** The reviewed preview row behind an endpoint and model, if any (contract A §1; PR B adds Anthropic's). */
function reviewedPreviewRow(endpoint:string,model:string) {
  return previewModelRowForEndpoint(endpoint,model);
}
/** Row-driven: only a reviewed row whose json_object is true (a DeepInfra row) may send response_format. */
function isJsonObjectResponseTarget(endpoint:string,model:string):boolean {
  return reviewedPreviewRow(endpoint,model)?.jsonObject === true;
}
export function providerTargetGatewayControls(target: ProviderDiscoveryTarget): ProviderTargetGatewayControls {
  return Object.freeze({
    ...(target.thinkingParameter === undefined || target.thinkingLevels === undefined ? {} : {
      thinking: Object.freeze({ parameter: target.thinkingParameter, levels: target.thinkingLevels })
    }),
    ...(target.contextWindowTokens === undefined ? {} : { contextWindowTokens: target.contextWindowTokens }),
    ...(isJsonObjectResponseTarget(target.baseUrl,target.model)?{supportsJsonObjectResponse:true}:{}),
    ...(target.adapterKind === undefined ? {} : { adapterKind: target.adapterKind })
  });
}

/** An integer price in micro-units per million tokens, or a typed refusal. */
function providerTargetPriceAmount(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0
    || value > Number.MAX_SAFE_INTEGER) {
    throw new TypeError("PROVIDER_DISCOVERY_TARGET_PRICE_INVALID");
  }
  return value;
}

/** Model scorecard §2.2: one of the two wire spellings, or a typed refusal. */
function providerTargetThinkingParameter(value: unknown): ThinkingParameter {
  if (typeof value !== "string" || !(THINKING_PARAMETERS as readonly string[]).includes(value)) {
    throw new TypeError("PROVIDER_DISCOVERY_TARGET_THINKING_INVALID");
  }
  return value as ThinkingParameter;
}

/** Model scorecard §2.2: 1..16 distinct level tokens, or a typed refusal. */
function providerTargetThinkingLevels(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_TARGET_THINKING_LEVELS
    || value.some((level) => typeof level !== "string" || !THINKING_LEVEL_TOKEN.test(level))
    || new Set(value).size !== value.length) {
    throw new TypeError("PROVIDER_DISCOVERY_TARGET_THINKING_INVALID");
  }
  return Object.freeze([...value] as string[]);
}

/**
 * Model scorecard §2.10: a positive whole number of tokens within the
 * usage-counter bound. One rule for the target parser and the gateway
 * constructor (task review fix round 1, finding 4).
 */
function isContextWindowTokens(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= MAX_USAGE_COUNTER;
}

function providerTargetContextWindow(value: unknown): number {
  if (!isContextWindowTokens(value)) {
    throw new TypeError("PROVIDER_DISCOVERY_TARGET_CONTEXT_WINDOW_INVALID");
  }
  return value;
}

function requiredProviderTargetText(value: unknown, code: string): string {
  if (typeof value !== "string" || value.trim() === "" || value !== value.trim()) {
    throw new TypeError(code);
  }
  return value;
}

function normalizedProviderBaseUrl(value: unknown): string {
  const source = requiredProviderTargetText(
    value,
    "PROVIDER_DISCOVERY_TARGET_BASE_URL_INVALID"
  );
  let parsed: URL;
  try {
    parsed = new URL(source);
  } catch {
    throw new TypeError("PROVIDER_DISCOVERY_TARGET_BASE_URL_INVALID");
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:")
    || parsed.username !== ""
    || parsed.password !== ""
    || parsed.search !== ""
    || parsed.hash !== "") {
    throw new TypeError("PROVIDER_DISCOVERY_TARGET_BASE_URL_INVALID");
  }
  parsed.pathname = parsed.pathname.replace(/\/+$/u, "");
  if (!parsed.pathname.endsWith("/v1") && parsed.toString() !== "https://api.deepinfra.com/v1/openai") {
    throw new TypeError("PROVIDER_DISCOVERY_TARGET_BASE_URL_INVALID");
  }
  return parsed.toString().replace(/\/$/u, "");
}

export function parseProviderDiscoveryTargets(
  source: string,
  /**
   * `adapterKind` is the register row's. `anthropic-messages-http` marks the
   * target native; an OpenAI-compatible kind (or none) keeps the OpenAI wire,
   * exactly as before PR B; any other kind is refused rather than silently sent
   * over the OpenAI wire (review fix, 2026-10-10).
   */
  configuredProviders: readonly Readonly<{ providerRef: string; maker: string; adapterKind?: string }>[]
): readonly ProviderDiscoveryTarget[] {
  if (Buffer.byteLength(source, "utf8") > MAX_PROVIDER_TARGET_CONFIG_BYTES) {
    throw new TypeError("PROVIDER_DISCOVERY_TARGETS_INVALID");
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(source);
  } catch {
    throw new TypeError("PROVIDER_DISCOVERY_TARGETS_INVALID");
  }
  if (!Array.isArray(decoded) || decoded.length < 1 || decoded.length > MAX_PROVIDER_TARGETS) {
    throw new TypeError("PROVIDER_DISCOVERY_TARGETS_INVALID");
  }
  const configuredByRef = new Map<string, string>();
  const nativeRefs = new Set<string>();
  for (const configured of configuredProviders) {
    const providerRef = requiredProviderTargetText(
      configured.providerRef,
      "CONFIGURED_PROVIDER_INVALID"
    );
    const maker = requiredProviderTargetText(configured.maker, "CONFIGURED_PROVIDER_INVALID");
    if (configuredByRef.has(providerRef)) throw new TypeError("CONFIGURED_PROVIDER_DUPLICATE");
    configuredByRef.set(providerRef, maker);
    if (configured.adapterKind !== undefined
      && !BUILT_IN_PROVIDER_ADAPTERS.some((adapter) => adapter.adapterKind === configured.adapterKind)) {
      throw new TypeError("PROVIDER_ADAPTER_KIND_UNKNOWN");
    }
    if (configured.adapterKind === ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND) nativeRefs.add(providerRef);
  }
  const targetsByRef = new Map<string, ProviderDiscoveryTarget>();
  for (const candidate of decoded) {
    if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
      throw new TypeError("PROVIDER_DISCOVERY_TARGETS_INVALID");
    }
    const row = candidate as Readonly<Record<string, unknown>>;
    if (Object.keys(row).some((key) => ![
      "provider_ref", "base_url", "model", "authorization_header", "authorization_file",
      // V-28: the vendor's price, declared beside the vendor.
      "input_price_micros_per_million", "output_price_micros_per_million",
      // Model scorecard §2.2 / §2.10: the thinking capability and the window.
      "thinking_parameter", "thinking_levels", "context_window_tokens"
    ].includes(key))) {
      throw new TypeError("PROVIDER_DISCOVERY_TARGETS_INVALID");
    }
    // Both sides or neither. A target with one half declared is an operator's
    // half-finished edit, and billing a call at half its price is worse than
    // refusing to start: the envelope would under-count every call for as long
    // as nobody noticed.
    const declaresInputPrice = row.input_price_micros_per_million !== undefined;
    const declaresOutputPrice = row.output_price_micros_per_million !== undefined;
    if (declaresInputPrice !== declaresOutputPrice) {
      throw new TypeError("PROVIDER_DISCOVERY_TARGET_PRICE_INVALID");
    }
    const price = declaresInputPrice
      ? Object.freeze({
          inputPriceMicrosPerMillionTokens:
            providerTargetPriceAmount(row.input_price_micros_per_million),
          outputPriceMicrosPerMillionTokens:
            providerTargetPriceAmount(row.output_price_micros_per_million)
        })
      : undefined;
    // Model scorecard §2.2: both or neither, exactly as the price. Half a
    // declaration is an operator's unfinished edit, and a guessed wire member is
    // a call the vendor refuses.
    const declaresThinkingParameter = row.thinking_parameter !== undefined;
    if (declaresThinkingParameter !== (row.thinking_levels !== undefined)) {
      throw new TypeError("PROVIDER_DISCOVERY_TARGET_THINKING_INVALID");
    }
    const thinking = declaresThinkingParameter
      ? Object.freeze({
          thinkingParameter: providerTargetThinkingParameter(row.thinking_parameter),
          thinkingLevels: providerTargetThinkingLevels(row.thinking_levels)
        })
      : undefined;
    const contextWindow = row.context_window_tokens === undefined
      ? undefined
      : Object.freeze({ contextWindowTokens: providerTargetContextWindow(row.context_window_tokens) });
    const providerRef = requiredProviderTargetText(
      row.provider_ref,
      "PROVIDER_DISCOVERY_TARGET_PROVIDER_REF_INVALID"
    );
    if (targetsByRef.has(providerRef)) {
      throw new TypeError("PROVIDER_DISCOVERY_TARGET_DUPLICATE");
    }
    const maker = configuredByRef.get(providerRef);
    if (maker === undefined) throw new TypeError("PROVIDER_DISCOVERY_TARGET_SET_MISMATCH");
    const native = nativeRefs.has(providerRef);
    const baseUrl = normalizedProviderBaseUrl(row.base_url);
    // Review fix: the wire and the host are tied both ways, so a vendor key is
    // never sent over the wrong wire and this wire's body never to another host.
    if (!isAnthropicHostPairing(native, baseUrl)) {
      throw new TypeError("PROVIDER_ADAPTER_HOST_MISMATCH");
    }
    // PR B: the Anthropic wire carries a level as `output_config.effort`, and
    // only the levels its contract lists; anything else is an operator's
    // declaration the vendor (or the preview gate) would refuse on every call.
    if (native && thinking !== undefined && !isAnthropicThinkingControl({
      parameter: thinking.thinkingParameter, levels: thinking.thinkingLevels
    })) {
      throw new TypeError("PROVIDER_DISCOVERY_TARGET_THINKING_INVALID");
    }
    const authorizationHeader = row.authorization_header === undefined
      ? undefined
      : requiredProviderTargetText(
          row.authorization_header,
          "PROVIDER_DISCOVERY_AUTHORIZATION_INVALID"
        );
    // V-9(2): a vendor's credential is named ONE way. Two declarations are an
    // operator's half-finished migration off the inline form, and guessing which
    // one is live is exactly how a retired key keeps being used.
    if (authorizationHeader !== undefined && row.authorization_file !== undefined) {
      throw new TypeError("PROVIDER_DISCOVERY_AUTHORIZATION_CONFLICT");
    }
    const authorizationFile = row.authorization_file === undefined
      ? undefined
      : requiredProviderTargetText(
          row.authorization_file,
          "PROVIDER_DISCOVERY_AUTHORIZATION_FILE_INVALID"
        );
    // Absolute, because a credential resolved against whatever directory the
    // unit happened to start in is not a credential anyone can audit.
    if (authorizationFile !== undefined && !authorizationFile.startsWith("/")) {
      throw new TypeError("PROVIDER_DISCOVERY_AUTHORIZATION_FILE_INVALID");
    }
    targetsByRef.set(providerRef, Object.freeze({
      providerRef,
      maker,
      baseUrl,
      model: requiredProviderTargetText(row.model, "PROVIDER_DISCOVERY_TARGET_MODEL_INVALID"),
      ...(authorizationHeader === undefined ? {} : { authorizationHeader }),
      ...(authorizationFile === undefined ? {} : { authorizationFile }),
      ...(price === undefined ? {} : price),
      ...(thinking === undefined ? {} : thinking),
      ...(contextWindow === undefined ? {} : contextWindow),
      ...(native ? { adapterKind: ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND } : {})
    }));
  }
  // A register ref added later to a provider that already had refs (PREVIEW_LATER_PROVIDER_REFS) may have no target yet:
  // the server then does not serve that model, and a settings version that seats it waits for its address. A retired
  // ref (PREVIEW_RETIRED_PROVIDER_REFS), which a register sealed before its row was removed still lists, needs none
  // either: no roster or seat can name it any more.
  const expected = [...configuredByRef.keys()].filter((providerRef) => targetsByRef.has(providerRef)
    || (!PREVIEW_LATER_PROVIDER_REFS.includes(providerRef) && !PREVIEW_RETIRED_PROVIDER_REFS.includes(providerRef)));
  if (targetsByRef.size !== expected.length) {
    throw new TypeError("PROVIDER_DISCOVERY_TARGET_SET_MISMATCH");
  }
  return Object.freeze(expected.map((providerRef) => {
    const target = targetsByRef.get(providerRef);
    if (target === undefined) throw new TypeError("PROVIDER_DISCOVERY_TARGET_SET_MISMATCH");
    return target;
  }));
}

/**
 * The four exact spellings L4-F7 has always PERMITTED as a cleartext relay host.
 *
 * It stays a narrow permit-list ON PURPOSE. Widening it would ADMIT more `http:`
 * targets in a local production deployment, which relaxes a floor; the hosted
 * rule below is a DENY-list, where the broad reading is the strict one. Two sets,
 * opposite polarity, each chosen so that the stricter reading wins.
 */
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);

/** 8 groups of an IPv6 address, or `undefined` if `value` is not one. */
function ipv6Groups(value: string): readonly number[] | undefined {
  if (!value.includes(":")) return undefined;
  let text = value;
  // A trailing dotted-quad (`::ffff:127.0.0.1`) is two more groups.
  const dotted = /:((?:\d{1,3}\.){3}\d{1,3})$/u.exec(text);
  if (dotted !== null) {
    const octets = ipv4Octets(dotted[1]!);
    if (octets === undefined) return undefined;
    const high = ((octets[0]! << 8) | octets[1]!).toString(16);
    const low = ((octets[2]! << 8) | octets[3]!).toString(16);
    text = `${text.slice(0, dotted.index)}:${high}:${low}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return undefined;
  const part = (half: string) => (half === "" ? [] : half.split(":"));
  const head = part(halves[0]!);
  const tail = halves.length === 2 ? part(halves[1]!) : [];
  const explicit = [...head, ...tail];
  if (explicit.some((group) => !/^[0-9a-f]{1,4}$/u.test(group))) return undefined;
  if (halves.length === 1) {
    return explicit.length === 8 ? explicit.map((group) => Number.parseInt(group, 16)) : undefined;
  }
  if (explicit.length > 7) return undefined;
  return [
    ...head.map((group) => Number.parseInt(group, 16)),
    ...Array.from({ length: 8 - explicit.length }, () => 0),
    ...tail.map((group) => Number.parseInt(group, 16))
  ];
}

/** Four octets of a dotted-quad, or `undefined`. Node canonicalises every other IPv4 form to this. */
function ipv4Octets(value: string): readonly number[] | undefined {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(value);
  if (match === null) return undefined;
  const octets = match.slice(1, 5).map((part) => Number(part));
  return octets.every((octet) => octet <= 255) ? octets : undefined;
}

/**
 * Names that mean this machine on the kit's own platform: `localhost` plus the
 * three aliases a stock Debian/Ubuntu `/etc/hosts` ships with. `.localhost` is
 * handled as a suffix below — RFC 6761 reserves the whole subtree.
 */
const THIS_MACHINE_NAMES = new Set([
  "localhost", "localhost.localdomain", "ip6-localhost", "ip6-loopback"
]);

/**
 * An IPv4 address that cannot leave this machine or this link:
 * `127.0.0.0/8` (loopback), `0.0.0.0/8` ("this network", which the stack treats
 * as the local host) and `169.254.0.0/16` (link-local, where a relay bound to the
 * web server's own autoconfigured address would sit).
 */
function isThisMachineIpv4(octets: readonly number[]): boolean {
  return octets[0] === 127
    || octets[0] === 0
    || (octets[0] === 169 && octets[1] === 254);
}

/**
 * C-I3 — an IPv4 address that cannot be a paid vendor's public API, because it
 * is not routable on the public internet at all: `10/8`, `172.16/12` and
 * `192.168/16` (RFC 1918) plus `100.64/10` (RFC 6598, carrier-grade NAT, which
 * is also where several hosts put their private networking).
 */
function isPrivateNetworkIpv4(octets: readonly number[]): boolean {
  return octets[0] === 10
    || (octets[0] === 172 && octets[1]! >= 16 && octets[1]! <= 31)
    || (octets[0] === 192 && octets[1] === 168)
    || (octets[0] === 100 && octets[1]! >= 64 && octets[1]! <= 127);
}

/** Case, a trailing dot and the brackets of an IPv6 literal, normalised away once. */
function normalizedHostLiteral(hostname: string): string {
  const bare = hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1)
    : hostname;
  return bare.toLowerCase().replace(/\.$/u, "");
}

/**
 * C-I3 — the same question as `isThisMachineHost`, one network out: is this
 * address on a PRIVATE network? Decided on the parsed literal, in the same
 * three families and the same order, so the two predicates cannot drift.
 */
function isPrivateNetworkHost(host: string): boolean {
  const octets = ipv4Octets(host);
  if (octets !== undefined) return isPrivateNetworkIpv4(octets);
  const groups = ipv6Groups(host);
  if (groups === undefined) return false;
  // fc00::/7 — unique local addresses (RFC 4193), the IPv6 private range.
  if ((groups[0]! & 0xfe00) === 0xfc00) return true;
  const leadingZeroes = groups.slice(0, 5).every((group) => group === 0);
  if (leadingZeroes && (groups[5] === 0xffff || groups[5] === 0)) {
    return isPrivateNetworkIpv4([
      groups[6]! >> 8, groups[6]! & 0xff, groups[7]! >> 8, groups[7]! & 0xff
    ]);
  }
  return false;
}

/**
 * One canonical key per literal ADDRESS, or `undefined` for a name.
 *
 * `10.0.0.2`, `[::ffff:10.0.0.2]` and `[::ffff:a00:2]` are one address written
 * three ways, and an interface reports only the first; keying them the same way
 * is what makes the comparison below independent of the spelling.
 */
function literalAddressKey(host: string): string | undefined {
  const octets = ipv4Octets(host);
  if (octets !== undefined) return `v4:${octets.join(".")}`;
  const groups = ipv6Groups(host);
  if (groups === undefined) return undefined;
  const leadingZeroes = groups.slice(0, 5).every((group) => group === 0);
  if (leadingZeroes && (groups[5] === 0xffff || groups[5] === 0)) {
    return `v4:${[
      groups[6]! >> 8, groups[6]! & 0xff, groups[7]! >> 8, groups[7]! & 0xff
    ].join(".")}`;
  }
  return `v6:${groups.join(":")}`;
}

/**
 * The address keys of a list of interface addresses. A scoped IPv6 address
 * (`fe80::1%en0`) names its interface in the zone id, which is not part of the
 * address, so the zone is dropped before the address is keyed.
 */
export function thisMachineAddressKeys(addresses: readonly string[]): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const address of addresses) {
    if (typeof address !== "string") continue;
    const key = literalAddressKey(normalizedHostLiteral(address.split("%")[0] ?? ""));
    if (key !== undefined) keys.add(key);
  }
  return keys;
}

/**
 * C-I3 — THIS HOST'S OWN ADDRESSES, READ ONCE AT START-UP.
 *
 * A hosted deployment answers on a PUBLIC address of its own, so no range check
 * can cover the case that matters most: `https://<the VPS's own address>/v1` is
 * a relay on the web server, and it is in no private range. The addresses are
 * read from `os.networkInterfaces()` — a local syscall, never DNS — ONCE, when
 * this module loads, so the hosted check stays a pure decision on the literal
 * address and no per-target lookup is introduced.
 */
const THIS_MACHINE_INTERFACE_ADDRESS_KEYS: ReadonlySet<string> = thisMachineAddressKeys(
  Object.values(networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .map((entry) => entry.address)
);

/**
 * V-9(c), review finding 1 — "is this address THIS MACHINE?", decided on the
 * PARSED address rather than on the spelling.
 *
 * It reads the LITERAL address written in the target's `base_url` and performs
 * NO NAME RESOLUTION: a public hostname whose A record points at `127.0.0.1` is
 * admitted here, and the operator is told so in the kit (README §11). A
 * resolved-address check is a separate control this function does not pretend to
 * be.
 *
 * The four-spelling permit-list above, read as a deny-list, admitted every alias
 * of loopback: `127.0.0.2`, `127.1`, `localhost.`, `relay.localhost`,
 * `[::ffff:127.0.0.1]` (which Node normalises to `[::ffff:7f00:1]`), `0.0.0.0`
 * and `[::]`. `https:` is no backstop on a host that installs its own CA
 * (`NODE_EXTRA_CA_CERTS`) and already runs internal TLS on loopback, so a TLS
 * relay on any of those aliases would have passed the hosted check.
 *
 * Refused: `127.0.0.0/8`, `0.0.0.0/8` and `169.254.0.0/16`; `::`, `::1` and
 * `fe80::/10`; an IPv4-mapped or IPv4-compatible IPv6 form of any of the IPv4
 * ranges; and the names `localhost`, `localhost.localdomain`, `ip6-localhost`,
 * `ip6-loopback` or anything under `.localhost`. Case and one trailing dot are
 * normalised away first.
 *
 * NOT refused: a real vendor whose name merely looks loopback-ish, such as
 * `127.0.0.1.vendor.example`, `notlocalhost.example` or
 * `localhost.localdomain.example`; and addresses just outside each range, such as
 * `169.253.0.1`, `1.0.0.1`, `[fe00::1]` and `[fec0::1]`. A deny-list that refused
 * those would be an outage rather than a protection.
 */
export function isThisMachineHost(hostname: string): boolean {
  const host = normalizedHostLiteral(hostname);
  if (THIS_MACHINE_NAMES.has(host) || host.endsWith(".localhost")) return true;
  const octets = ipv4Octets(host);
  if (octets !== undefined) return isThisMachineIpv4(octets);
  const groups = ipv6Groups(host);
  if (groups === undefined) return false;
  // fe80::/10 — the link-local block, where an interface's autoconfigured
  // address lives. A relay bound to the web server's own fe80: address is on
  // this machine by any reading.
  if ((groups[0]! & 0xffc0) === 0xfe80) return true;
  const leadingZeroes = groups.slice(0, 5).every((group) => group === 0);
  if (leadingZeroes && groups[5] === 0 && groups[6] === 0 && groups[7] === 1) return true;
  // `::ffff:a.b.c.d` (mapped) and `::a.b.c.d` (compatible) both carry an IPv4
  // address in the last two groups — `::` itself is `::0.0.0.0` — so the same
  // IPv4 decision settles them. That is what keeps the two families in step.
  if (leadingZeroes && (groups[5] === 0xffff || groups[5] === 0)) {
    return isThisMachineIpv4([
      groups[6]! >> 8, groups[6]! & 0xff, groups[7]! >> 8, groups[7]! & 0xff
    ]);
  }
  return false;
}

/**
 * C-I3 (final review, area C) — WHAT A HOSTED VENDOR TARGET MAY NOT NAME.
 *
 * `isThisMachineHost` alone stopped at loopback, `0.0.0.0/8` and link-local. It
 * therefore ADMITTED the two shapes a hosted operator is most likely to reach
 * for: a relay one hop away on the private side (`https://10.0.0.2:8443/v1`,
 * `192.168/16`, `172.16/12`, CGNAT `100.64/10`, ULA `fc00::/7`, and every
 * IPv4-mapped spelling of those), and the web server's OWN routable address.
 * Neither can be a paid vendor's public API, and both are the local-mode relay
 * path V-9(c) ruled must not run hosted.
 *
 * Three clauses, all decided on the parsed LITERAL address and with
 * no name resolution anywhere:
 *
 *  1. this machine, exactly as before — nothing that was refused is admitted now;
 *  2. the private ranges, which are unroutable on the public internet;
 *  3. the addresses this host actually holds, read once from
 *     `os.networkInterfaces()` at start-up.
 *
 * A NAME is still never resolved: `127.0.0.1.nip.io`, or any public name whose
 * A record points inward, is admitted and is the operator's responsibility —
 * the kit's §11 says so in as many words, and a resolved-address check is a
 * separate control this function does not pretend to be.
 *
 * `ownAddressKeys` is a parameter so the class can be driven deterministically
 * in a test; the shipped call sites take the start-up set.
 */
export function isRefusedHostedProviderHost(
  hostname: string,
  ownAddressKeys: ReadonlySet<string> = THIS_MACHINE_INTERFACE_ADDRESS_KEYS
): boolean {
  if (isThisMachineHost(hostname)) return true;
  const host = normalizedHostLiteral(hostname);
  if (isPrivateNetworkHost(host)) return true;
  const key = literalAddressKey(host);
  return key !== undefined && ownAddressKeys.has(key);
}

/**
 * L4-F7: in production a cleartext `http:` base URL may only point at a loopback relay; any
 * other `http:` target would carry the bearer `authorization_header` and every prompt off-box
 * unencrypted. `https:` targets and non-production environments are untouched.
 *
 * V-9(c): this is the LOCAL deployment's floor and nothing else. Local mode is a supported
 * product path — the command-line relays and loopback model servers — so loopback `http:` stays
 * lawful here, byte-for-byte as before the mode existed. The hosted deployment's own rule is
 * `assertHostedProviderTargets`, and `assertDeploymentProviderTargets` picks between them.
 */
export function assertProductionProviderTargets(
  targets: readonly ProviderDiscoveryTarget[],
  nodeEnv: string | undefined
): void {
  if (nodeEnv !== "production") return;
  for (const target of targets) {
    const parsed = new URL(target.baseUrl);
    if (parsed.protocol === "http:" && !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
      throw new TypeError(`PROVIDER_BASE_URL_TLS_REQUIRED:${target.providerRef}`);
    }
  }
}

/**
 * V-9(c) / task 10a — the HOSTED deployment's provider rule.
 *
 * The commercial website reaches paid vendor APIs and nothing else:
 *
 * - every base URL is `https:` — a cleartext hop would carry the vendor credential and every
 *   prompt in the clear, and there is no loopback exception here (see below);
 * - no target whose base URL NAMES this machine or a private network
 *   (`isRefusedHostedProviderHost`: loopback and its aliases, the RFC 1918 ranges, CGNAT, ULA,
 *   and this host's own interface addresses read once at start-up) — a relay or a local model
 *   server on the web server, or one hop away on its private side, is precisely the local-mode
 *   path V ruled must not run hosted (V-30(1) says the same for the support chat). Every clause
 *   is decided on the parsed LITERAL address and not on the spelling, and NONE does name
 *   resolution: a public hostname pointed at loopback is admitted and is the operator's
 *   responsibility — README §11 says so, and it is the one sentence there this rule does not
 *   cover;
 * - no credential inline in `PROVIDER_DISCOVERY_TARGETS_JSON`. Hosted credentials live in
 *   custody-checked FILES (`authorization_file`, task 10b), so a bearer token can never sit in
 *   an `EnvironmentFile`, in `/proc/<pid>/environ` or in a process listing.
 *
 * Every refusal names the provider ref and NOTHING of the credential.
 */
export function assertHostedProviderTargets(
  targets: readonly ProviderDiscoveryTarget[]
): void {
  for (const target of targets) {
    const parsed = new URL(target.baseUrl);
    if (parsed.protocol !== "https:") {
      throw new TypeError(`PROVIDER_BASE_URL_TLS_REQUIRED:${target.providerRef}`);
    }
    // C-I3: one code for the whole class. `PROVIDER_TARGET_LOOPBACK_REFUSED` is
    // the name every pinned copy of the error alphabet already carries, and a
    // private-range target is refused for the same reason a loopback one is.
    if (isRefusedHostedProviderHost(parsed.hostname)) {
      throw new TypeError(`PROVIDER_TARGET_LOOPBACK_REFUSED:${target.providerRef}`);
    }
    if (target.authorizationHeader !== undefined) {
      throw new TypeError(`PROVIDER_INLINE_CREDENTIAL_REFUSED:${target.providerRef}`);
    }
  }
}

/**
 * V-28 — A HOSTED DEBATE TARGET MUST DECLARE ITS PRICE.
 *
 * Without one its calls cannot be billed against the per-run or the daily
 * envelope, so its spend is unbounded in exactly the way V-28(3) refuses to
 * allow — and unbounded SILENTLY, since every call would charge zero. Same
 * fail-closed reasoning as the vendor that reports no usage, one step earlier:
 * refuse at boot, where the operator can fix the declaration, rather than
 * mid-debate.
 *
 * DELIBERATELY SEPARATE from `assertHostedProviderTargets`. That function is the
 * URL-and-credential rule, and the support chat's own model target goes through
 * it too (V-30, `parseSupportModelTargetJson`) — but the support chat keeps its
 * OWN spend accounting on `support.message`, which task 12 owns and task 11 was
 * told not to duplicate, so nothing would read a price declared on it. A
 * requirement nobody consumes is configuration theatre. The rule therefore lives
 * with the control that consumes it, and the two shipped roots call it on the
 * DEBATE targets beside the mode decision.
 */
export function assertPricedProviderTargets(
  targets: readonly ProviderDiscoveryTarget[],
  mode: "hosted" | "local"
): void {
  if (mode !== "hosted") return;
  for (const target of targets) {
    const price = providerTargetPrice(target);
    if (price === null) {
      throw new TypeError(`PROVIDER_TARGET_PRICE_REQUIRED:${target.providerRef}`);
    }
    /**
     * C2 (review round 2) — A DECLARED PRICE OF ZERO IS NOT A PRICE.
     *
     * Zero is a lawful integer and it PROPAGATES: every projection and every
     * charge comes back 0, the run's total never moves, and both ceilings bound
     * nothing — silently, with every other check green. One mistyped line in the
     * target declaration and the whole control is off. The floor is one
     * micro-unit per million tokens (1e-6 USD per million), far below any real
     * vendor and impossible to reach by accident.
     */
    if (price.inputMicrosPerMillionTokens < 1 || price.outputMicrosPerMillionTokens < 1) {
      throw new TypeError(`PROVIDER_TARGET_PRICE_ZERO:${target.providerRef}`);
    }
  }
}

/**
 * The ONE decision both shipped composition roots take over their parsed targets. The mode comes
 * from the register loader (`DEPLOYMENT_MODE`), so it is resolved before the first target is read.
 */
export function assertDeploymentProviderTargets(
  targets: readonly ProviderDiscoveryTarget[],
  deployment: Readonly<{ mode: "hosted" | "local"; nodeEnv: string | undefined }>
): void {
  if (deployment.mode === "hosted") {
    assertHostedProviderTargets(targets);
    return;
  }
  assertProductionProviderTargets(targets, deployment.nodeEnv);
}

/**
 * Nothing was provisioned at the declared path. It gets its OWN top-level
 * refusal rather than a line in the `UNUSABLE` bucket, because the operator
 * action differs: provision the file, rather than inspect the one that is there.
 */
const PROVIDER_CREDENTIAL_ABSENT_CODE = "PROVIDER_CREDENTIAL_FILE_ABSENT";

/**
 * The refusal codes `resolveProviderTargetCredentials` will repeat; anything else
 * is UNKNOWN. This is an INVENTORY of what the shipped reader can emit, and the
 * kit's §11 table is pinned against it, so the two cannot drift.
 *
 * `KEK_UNRESOLVED` was dropped here: `readCustodyAuthorizationHeader` translates
 * it to `PROVIDER_CREDENTIAL_FILE_ABSENT` at source, so nothing on this path can
 * produce it any more and listing it would promise an operator a code they will
 * never see. `CUSTODY_GROUP_UNRESOLVED` stays: the group is resolved eagerly at
 * boot today, but `@debateai/crypto`'s own reader deliberately carries that error
 * through its catch rather than collapsing it, and if that resolution ever
 * becomes lazy the operator must still be told the real reason instead of UNKNOWN.
 */
const PROVIDER_CREDENTIAL_REFUSAL_CODES = Object.freeze([
  "SECRET_CUSTODY_INVALID",
  "CUSTODY_GROUP_UNRESOLVED",
  "PROVIDER_CREDENTIAL_FILE_INVALID"
] as const);

/** One printable header line — the same shape `@debateai/crypto` enforces on the file. */
const PRINTABLE_HEADER_LINE = /^[\x20-\x7e]+$/u;

function providerCredentialRefusalCode(error: unknown): string {
  const code = (error as Readonly<{ code?: unknown }>)?.code;
  return typeof code === "string"
    && (PROVIDER_CREDENTIAL_REFUSAL_CODES as readonly string[]).includes(code)
    ? code
    : "UNKNOWN";
}

/**
 * V-9(2) / task 10b — the ONE place a declared credential FILE becomes an
 * in-memory `authorization` header.
 *
 * `readAuthorizationHeader` is the seam: the shipped composition roots pass
 * `readCustodyAuthorizationHeader` from `@debateai/crypto`, so the file is read
 * under the same custody contract as every key file and the bytes are zeroed
 * after the header is built. Nothing here opens a file, which is what keeps this
 * decision testable without one.
 *
 * The resolved target DROPS `authorizationFile`: after this, no gateway, probe,
 * log line or error carries a credential path, and nothing downstream can re-open
 * it. A refusal names the provider ref and a code from a CLOSED set — never the
 * path, never the thrown message, never a byte of the credential.
 */
export function resolveProviderTargetCredentials(
  targets: readonly ProviderDiscoveryTarget[],
  readAuthorizationHeader: (path: string) => string
): readonly ProviderDiscoveryTarget[] {
  return Object.freeze(targets.map((target) => {
    if (target.authorizationFile === undefined) return target;
    const { authorizationFile, ...rest } = target;
    let authorizationHeader: string;
    try {
      authorizationHeader = readAuthorizationHeader(authorizationFile);
    } catch (error) {
      if ((error as Readonly<{ code?: unknown }>)?.code === PROVIDER_CREDENTIAL_ABSENT_CODE) {
        throw new TypeError(`PROVIDER_AUTHORIZATION_FILE_ABSENT:${target.providerRef}`);
      }
      throw new TypeError(
        `PROVIDER_AUTHORIZATION_FILE_UNUSABLE:${target.providerRef}:${providerCredentialRefusalCode(error)}`
      );
    }
    if (typeof authorizationHeader !== "string"
      || !PRINTABLE_HEADER_LINE.test(authorizationHeader)
      || authorizationHeader !== authorizationHeader.trim()) {
      throw new TypeError(
        `PROVIDER_AUTHORIZATION_FILE_UNUSABLE:${target.providerRef}:PROVIDER_CREDENTIAL_FILE_INVALID`
      );
    }
    return Object.freeze({ ...rest, authorizationHeader });
  }));
}

export interface ProviderAdapterRegistration {
  readonly providerRef: string;
  readonly adapterKind: string;
  readonly maker: string;
}

export const OPENAI_COMPATIBLE_HTTP_ADAPTER_KIND = "openai-compatible-http" as const;
export const BUILT_IN_PROVIDER_ADAPTERS = Object.freeze([
  Object.freeze({ adapterKind: OPENAI_COMPATIBLE_HTTP_ADAPTER_KIND, implementation: "OpenAICompatibleProviderGateway" }),
  Object.freeze({ adapterKind: "vllm-openai-compatible-http", implementation: "VllmOpenAICompatibleProviderGateway" }),
  // Multi-model preview, PR B: the native Messages wire (./anthropic-messages.ts).
  Object.freeze({ adapterKind: ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND, implementation: "AnthropicMessagesProviderGateway" })
] as const);

export function selectProviderAdapter(
  providerRef: string,
  configured: readonly ProviderAdapterRegistration[]
): ProviderAdapterRegistration {
  const selected = configured.find((candidate) => candidate.providerRef === providerRef);
  if (selected === undefined) throw new TypeError(`Configured provider is unresolved: ${providerRef}`);
  if (selected.maker.trim().length === 0 || selected.adapterKind.trim().length === 0) {
    throw new TypeError(`Configured provider has incomplete adapter metadata: ${providerRef}`);
  }
  return Object.freeze({ ...selected });
}

/** LG-A (INTERFACE §4): what one attempt sent — the step's own packet, the short follow-up, the full re-ask, the structure-repair call, or a cut-off reply's resend. */
export type ReplyForm = "ORIGINAL" | "PATCH" | "FULL" | "STRUCTURE" | "LENGTH_RETRY";

export interface RawArtifactInput {
  readonly artifactId: string;
  readonly attemptId: string;
  readonly runId: string | null;
  readonly providerRef: string;
  readonly provider: ProviderWireKind;
  readonly model: string;
  readonly maker: string;
  readonly modelVersion: string | null;
  readonly rawText: string;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly parseStatus: "PARSED" | "UNPARSED" | "PARSE_FAILED" | "SCHEMA_FAILED";
  readonly parseError?: string | null;
  readonly inputHash: string;
  readonly contractHash: string;
  readonly contentHash: string;
  /** Model scorecard §2.3: the vendor-reported thinking tokens of this attempt; null when not reported. */
  readonly thinkingTokens?: number | null;
  /** LG-A (INTERFACE §4, migration 0120): every repair the accepted reply needed, in order; null when none. Codes only. */
  readonly replyRepairs?: readonly ModelJsonRepair[] | null;
  /** LG-A: the class of a refused reply (`replyFailureClassOf`); null for an accepted one. */
  readonly replyFailureClass?: ReplyFailureClass | null;
  /** LG-A: what this attempt sent. */
  readonly replyForm?: ReplyForm | null;
  /** LG-B writes it (the vendor's cached input count). */
  readonly cachedInputTokens?: number | null;
  /**
   * What the vendor reported written to its prompt cache (`reportedCacheWriteTokens`, migration 0238): every lifetime
   * together, and the 1-hour part where the vendor splits it; null when not reported.
   */
  readonly cacheWriteTokens?: number | null;
  readonly cacheWriteOneHourTokens?: number | null;
  /** LG-C writes it (the words the AI was guided to). */
  readonly guidedWords?: number | null;
  /** LG-B writes it (the words the AI wrote). */
  readonly actualWords?: number | null;
  /**
   * What a reply its check refused broke (./refusal-record.ts, migration 0233): codes and the answer form's own names, never a
   * word of the reply; null for a reply its check did not refuse.
   */
  readonly refusalIssues?: readonly RefusalIssue[] | null;
}

export interface ProviderLedgerInput {
  readonly runId: string | null;
  readonly attemptId: string;
  readonly actionKind: "MODEL_CALL";
  readonly callSiteKey: string;
  readonly subjectItemId: string;
  readonly stanceAtAction: "UNASSIGNED";
  /** REFUSED: a `ProviderUnbilledRefusal` (nothing billed); no attempt count includes it (spec 2026-10-11 §1.2). */
  readonly outcome: "OK" | "FAILED" | "TIMED_OUT" | "REFUSED";
  readonly inputHash: string;
  readonly contractHash: string;
  readonly actorRef: string;
  readonly rawArtifactRef: string | null;
  readonly startedAt: Date;
  readonly finishedAt: Date;
  /** Model scorecard §2.1: the debate job; null for a caller that names none. */
  readonly modelRole?: DebateRole | null;
  /** Model scorecard §2.3: the scorecard candidate and the scorecard version of the seat. */
  readonly candidateId?: string | null;
  readonly scorecardVersion?: number | null;
  /** Model scorecard §2.2: the level the attempt ran at (the relay's echo, else the level sent) or DEFAULT_ONLY. */
  readonly thinkingLevel?: string | null;
}

/**
 * Model scorecard §2.3 — the exact prompt of ONE attempt, handed to the
 * composition before the attempt is sent. `promptText` is the `messages`
 * member exactly as it is serialised into the request body; `messages` is the
 * same value, for the canonical fingerprint the composition computes. The
 * gateway never stores it itself: the store is the run's content envelope.
 * W3-0: for a call with `vendorPacketOf` it is the attempt's RECORDED form (the
 * page references), never the sent one with the page texts in it.
 */
export interface CallPromptRecordInput {
  readonly runId: string;
  readonly attemptId: string;
  readonly promptText: string;
  readonly messages: PromptPacket["messages"];
}

/**
 * V-28 (DL4-F2) — THE MONEY SEAM.
 *
 * The gateway holds the two facts only it knows (the exact bytes about to be
 * sent, and this attempt's own token bound) and the usage the vendor reported;
 * the POLICY — prices, ceilings, the running total, whether this deployment
 * requires reported usage — lives entirely behind this interface, in
 * `@debateai/budget`. That is what keeps this package free of the ledger and
 * keeps every money rule testable without a database.
 *
 * Both members may refuse by throwing a typed error. A refusal from
 * `assertCallAllowed` is raised BEFORE the request is sent, so nothing is
 * recorded for it — exactly like `assertAttemptAllowed`. A refusal from
 * `recordCall` is raised AFTER a call that has already been made and paid for,
 * so the attempt is in the ledger with its artifact first. Neither is retried:
 * see `PROVIDER_COST_ENVELOPE_REFUSAL_CODES`.
 */
/**
 * How one send of a call ended, for a process that is asked to end:
 *   RECORDED     its call record is written, and its charge where it has one;
 *   NOT_WRITTEN  it left, and its record or its charge could not be written;
 *   CUT_CHARGED  it was cut, and its possible bill is written as that of a call never answered: the site's, no person's;
 *   CUT          it was cut, and nothing was written of a bill (nothing is charged here, or it could not be written).
 */
export type ProviderSendEnd = "RECORDED" | "NOT_WRITTEN" | "CUT_CHARGED" | "CUT";

/** What a process that may be asked to end needs of every send of a call, a later try inside the call included. */
export type ProviderSendWatch = Readonly<{
  /**
   * Asked in the same moment as the send, with nothing awaited in between, and again before a gate's client sends that request a second time
   * (send-again-mark.ts). It throws to keep it: no record, no charge, no retry.
   */
  leaving(): void;
  /** Aborted when the process waits no longer. A send still open then is charged as never answered and gets no call record, so a later copy asks again. */
  cut: AbortSignal;
  /** Once for every send that left, but one a gate refused and whose second send was kept: nothing of it reached an AI. */
  ended(how: ProviderSendEnd): void;
}>;

/** One attempt as a caller's own money check sees it before it is sent (`ProviderCallRequest.admitAttempt`). */
export type AttemptProjection = Readonly<{
  /** The attempt's place in its call: 1 is the call's first send. */
  attempt: number;
  callSiteKey: string;
  providerRef: string;
  /** Bytes of the request body about to be sent, measured exactly, as the money seam measures them. */
  requestBytes: number;
  /** This attempt's max_tokens. */
  completionTokenCeiling: number;
}>;

export interface ProviderCostEnvelopeSeam {
  readonly assertCallAllowed: (projection: Readonly<{
    /** Bytes of the request body that is about to be sent, measured exactly. */
    requestBytes: number;
    /** This attempt's `max_tokens`, which a length retry raises (W10/2). */
    completionTokenCeiling: number;
    /** T12-R0: the request's `keepRoomMicros`, only when it names one: money the call must leave unspent. */
    keepRoomMicros?: number;
  }>) => void | ProviderCallAdmission | Promise<void | ProviderCallAdmission>;
  /**
   * CHARGE what the vendor billed. Called for every attempt that produced a
   * response body, whatever the engine then decides about it, and it NEVER
   * refuses: it records money already taken, and a refusal here would be a
   * reason not to record it (I4). An attempt that was sent and never got this
   * far is charged by `recordUnanswered` instead (NV-50).
   */
  readonly recordCall: (observed: Readonly<{
    providerRef: string;
    admission?: ProviderCallAdmission;
    /**
     * The vendor's usage block EXACTLY as it arrived — not the strict parse.
     * A malformed count does not make a billed call free (Important 1), so the
     * policy reads this leniently and uses `projection` for what it cannot
     * read. `undefined` means the answer carried no usage member at all.
     */
    usage: unknown;
    /** This attempt's own pre-send maximum, the two facts `assertCallAllowed` got. */
    projection: Readonly<{ requestBytes: number; completionTokenCeiling: number }>;
    /**
     * Model scorecard §2.3: the gateway attempt this charge pays for — the id
     * its artifact already carries and its ledger row will carry
     * (`ledger.model_spend.attempt_id`). The gateway always passes it.
     */
    attemptId?: string;
    /** The reply was refused by our own fault (`ContentClassification.sitePays`): the site takes this one charge over. */
    sitePays?: true;
  }>) => void | Promise<void>;
  /**
   * NV-50 (security audit run 3): called once for an attempt that was SENT, may
   * have been billed (`mayHaveBeenBilled`), and never reached `recordCall` — a
   * deadline, a dropped connection, a reply that could not be read or stored.
   * `usage` is the body's usage block when a body was read, else undefined; the
   * policy charges it, or else `projection`'s maximum, before the next attempt is
   * admitted. A throw means the charge could not be recorded, and the call then
   * stops: no attempt is sent while an earlier one's money is unrecorded.
   * Optional: a seam without it keeps the old behaviour.
   */
  readonly recordUnanswered?: (observed: Readonly<{
    providerRef: string;
    admission?: ProviderCallAdmission;
    usage: unknown;
    projection: Readonly<{ requestBytes: number; completionTokenCeiling: number }>;
    attemptId: string;
    /** This process cut the call itself: its possible bill is the site's, and no debate's or story's own limit counts it. */
    sitePays?: true;
  }>) => void | Promise<void>;
  /**
   * The HOSTED requirement, asked only of a SUCCESSFUL completion: a vendor that
   * answered and reported no usage cannot be billed, so nothing that follows can
   * be bounded. Separate from `recordCall` because an error page reports no
   * usage either, and a transport failure must not be renamed as an unbillable
   * vendor (I4).
   */
  readonly assertUsageReported: (observed: Readonly<{
    providerRef: string;
    usage: unknown;
  }>) => void | Promise<void>;
}

export interface OpenAICompatibleGatewayOptions {
  readonly supportsJsonObjectResponse?: boolean;
  /**
   * Multi-model preview, PR B: the wire this gateway speaks. Absent = the
   * OpenAI-compatible `/chat/completions` wire, byte for byte as before. With
   * `anthropic-messages-http` the SAME attempt loop posts the Messages body to
   * `/messages` and reads the reply through ./anthropic-messages.ts; nothing
   * else about the loop changes. `providerTargetGatewayControls` sets it from
   * the target, so a composition root needs no change of its own.
   */
  readonly adapterKind?: typeof ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND;
  readonly endpoint: string;
  readonly model: string;
  readonly maker: string;
  readonly authorizationHeader?: string;
  readonly persistRawArtifact: (artifact: RawArtifactInput) => Promise<string>;
  readonly appendLedgerEntry: (entry: ProviderLedgerInput) => Promise<string>;
  /**
   * The record already written of this attempt's usable answer, or null. Asked before that record is written again: the database may have
   * written it and only its word of it was lost, and a second record would count one answer as two calls. Absent: it is not asked.
   */
  readonly answerRecordOf?: (attempt: Readonly<{ runId: string | null; attemptId: string }>) => Promise<string | null>;
  readonly assertNoOpenWriteTransaction: () => void;
  readonly fetchImplementation?: typeof fetch;
  /** L4-F8: seam for the bounded backoff between HTTP attempts; real time by default. */
  readonly sleepImplementation?: (milliseconds: number) => Promise<void>;
  /**
   * Model scorecard §2.2: from the target's `thinking_parameter` /
   * `thinking_levels` (`providerTargetGatewayControls`). Absent = the
   * connection is DEFAULT_ONLY.
   */
  readonly thinking?: Readonly<{ parameter: ThinkingParameter; levels: readonly string[] }>;
  /** Model scorecard §2.10: from the target's `context_window_tokens`. Absent = no window check. */
  readonly contextWindowTokens?: number;
  /**
   * Contract A §2 (preview multi-model, 2026-10-10): the target's largest `max_tokens`. Every
   * attempt's bound, a length retry's raised one included, is clamped to it before the body is
   * built, so the guarded fetch never sees a bound its row refuses. Absent = no clamp.
   */
  readonly maxOutputTokens?: number;
  /**
   * R22 decision 28: Anthropic's free token count. A call with `sentInputTokensBelow` whose estimate looks close to the line
   * (`ANTHROPIC_TOKEN_COUNT.fromEstimate`), or over it, asks it first, for each attempt's packet as sent, and the count decides.
   * Absent, or a failed count: the estimate alone. It is also handed to `vendorPacketOf`, for a caller's own guard.
   */
  readonly countInputTokens?: TokenCounter;
  /**
   * Length guidance L30 (LG-B): on the Anthropic wire only, send the first user turn's material with the cache mark
   * (anthropic-messages.ts anthropicCacheableMessages). Set by `previewTargetGatewayControls` for the preview's Anthropic
   * rows. Absent: today's body. Refused on any other wire.
   */
  readonly cacheFirstUserTurn?: boolean;
  /**
   * The prompt-cache member every POST of this gateway carries (./prompt-cache.ts), on the OpenAI-compatible wire only and
   * only a form the reviewed row's gate takes (`previewPromptCacheFormFits`). Set by `previewTargetGatewayControls` for a
   * row whose switch is on, when the preview setting says that row's gate takes the cache members. Absent: today's body.
   * A POST whose body with the member would pass the packet cap, or move from a standard call's size to a larger one, goes
   * without it, as today.
   */
  readonly promptCache?: PreviewPromptCacheForm;
  /**
   * Model scorecard §2.3: records each attempt's prompt just before it is sent.
   * Optional: the unit doubles and a gateway with no debate run record none.
   * The runner's `createPostgresProviderGateway` always supplies it
   * (`ledger.call_prompt`, through the run's content envelope).
   */
  readonly persistCallPrompt?: (prompt: CallPromptRecordInput) => Promise<void>;
}

/**
 * V-28: refusals the money seam raises. Neither is repaired by asking again — a
 * ceiling already reached is still reached one backoff later, and a vendor that
 * reports no usage will report none on the retry — so both leave the attempt
 * loop unwrapped rather than being absorbed into it and re-emerging as
 * PROVIDER_CALL_FAILED after the ceiling is spent, which is the confusion the
 * model-identity short-circuit exists to avoid.
 */
export const PROVIDER_COST_ENVELOPE_REFUSAL_CODES = Object.freeze([
  "RUN_COST_ENVELOPE_MONEY_REACHED",
  "PROVIDER_USAGE_UNREPORTED",
  // Round 2, Critical B: a charge that cannot be computed exactly is raised
  // HERE, inside the attempt loop, and a retry would be a second billed call
  // for the same unrepresentable number.
  "COST_ENVELOPE_CHARGE_UNREPRESENTABLE",
  "INTERNAL_PROVIDER_FRAME_INVALID",
  "INTERNAL_PROVIDER_SETTLEMENT_UNCERTAIN",
  // B9 (budget spec §2.9): the seam's shared wall raises the day mid-run under
  // the new settings, before sending; retrying a day that is spent would be as
  // pointless as retrying a run that is.
  "DAILY_COST_ENVELOPE_REACHED",
  // B9: and one of the run owner's windows, the same way.
  "PERSON_ALLOWANCE_REACHED"
] as const);

/**
 * NV-50: the causes Node's fetch gives a connection that was NEVER established (refused, no such host, a lookup that
 * failed for now, no route, the connect deadline). Nothing reached the vendor, so nothing was billed.
 */
const NEVER_CONNECTED_CAUSES: ReadonlySet<string> = new Set([
  "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"
]);

/** NV-50, rule 5's exception: a fetch failure whose cause says the connection was never made. */
function neverConnected(error: unknown): boolean {
  if (!(error instanceof TypeError)) return false;
  const code = (error as { cause?: { code?: unknown } }).cause?.code;
  return typeof code === "string" && NEVER_CONNECTED_CAUSES.has(code);
}

/**
 * NV-50 — MAY THIS FAILED ATTEMPT HAVE BEEN BILLED? Asked only of an attempt that was sent (the line before the fetch
 * ran) and never reached `recordCall`. The rules, in order:
 *  1. a `ProviderUnbilledRefusal` provably cost nothing: no;
 *  2. the fetch returned, so the vendor answered (a body-read, parse, artifact-store or any later failure): yes;
 *  3. a `ProviderSentBilledFailure` (the preview gate sent the call and booked its maximum): yes;
 *  4. any other typed error raised from inside the fetch: no. Node's fetch never throws one; only an in-process wrapper
 *     does (the preview's guarded fetch and its gate RPC, which the hosted preview runner uses beside the money seam).
 *     Its doubtful outcomes (STOPPED, a lost reply) are short-circuit codes, booked by the gate's own ledger;
 *  5. a `TypeError`: only Node's own network failure, "fetch failed", and only when its cause is not a connection that
 *     was never made. Any other TypeError is fetch's argument check or the preview wrapper's own refusal: nothing left;
 *  6. anything else (a deadline's TimeoutError or AbortError, an unknown throw): yes, conservatively.
 */
function mayHaveBeenBilled(error: unknown, fetchReturned: boolean): boolean {
  if (error instanceof ProviderUnbilledRefusal) return false;
  if (fetchReturned) return true;
  if (error instanceof ProviderSentBilledFailure) return true;
  if (error instanceof TypedDomainError) return false;
  if (error instanceof TypeError) return error.message === "fetch failed" && !neverConnected(error);
  return true;
}

/**
 * The call was on its way behind a spending gate, whose reply was given up. A gate books such a call in its own ledger, so rule 4 above leaves it
 * there. When this process itself cut the call, it is written as never answered all the same: the owner's cost page, which reads no gate's
 * ledger, is where a cut call is looked for.
 */
function gateReplyLost(error: unknown): boolean {
  return error instanceof TypedDomainError && error.code === "PROVIDER_USAGE_UNREPORTED";
}

/** L4-F3: a provider body is streamed and abandoned past this many bytes; nothing of it is persisted. */
const MAX_PROVIDER_RESPONSE_BYTES = 4 * 1024 * 1024;
/**
 * L4-F2: the serialised request packet is bounded before it is sent. The structural ceiling counts
 * attempts, not tokens, so an unbounded packet turns one ask into unbounded model spend. An
 * oversized packet is a refused attempt — recorded, never sent, never retried.
 */
const MAX_PROVIDER_REQUEST_PACKET_BYTES = 256 * 1024;
/** L29: the largest per-call cap a request may name (`packetByteCap`); the preview gate's own outer request bound. */
const MAX_PROVIDER_REQUEST_PACKET_BYTES_CEILING = 1024 * 1024;
/** Patch follow-up: room left in the packet cap for the body's other members around the messages. */
const PATCH_PACKET_HEADROOM_BYTES = 4 * 1024;
/** L4-F8: bounded exponential backoff between HTTP attempts — 250 ms x 2^n, capped at 4 s. */
const PROVIDER_BACKOFF_BASE_MS = 250;
const PROVIDER_BACKOFF_CAP_MS = 4_000;
const MAX_PROVIDER_MODEL_CHARS = 256;
const MAX_USAGE_COUNTER = 2 ** 31 - 1;

/**
 * Model scorecard §2.10 — THE ONE LOCAL PROMPT-SIZE ESTIMATE: characters / 4,
 * rounded up, summed over every message's content. It is the common rule of
 * thumb for English on BPE vocabularies, simple and deterministic on purpose,
 * not a tokenizer. It UNDER-counts dense text (JSON, Romanian diacritics,
 * code), which is why it is NEVER the window wall (R1: the wall is
 * `estimateWindowTokens` below). It sizes estimates only — the replay tool's
 * `promptTokensEstimate` and the relays' informational overhead line — and it
 * never prices money (that is `@debateai/budget`'s byte projection).
 */
const PROMPT_CHARACTERS_PER_TOKEN = 4;

export function estimatePromptTokens(messages: PromptPacket["messages"]): number {
  let characters = 0;
  for (const message of messages) characters += message.content.length;
  return Math.ceil(characters / PROMPT_CHARACTERS_PER_TOKEN);
}

/**
 * Model scorecard §2.10, assembler reconciliation R1 — THE WINDOW WALL: UTF-8
 * bytes / 2, rounded up, summed over every message's content. It is the SAME
 * rule the relays apply before spawning (`acceptance/relay-core.ts`
 * `exceedsContextWindow`) and the project's conservative floor
 * (`@debateai/budget` projects a request at 2 bytes per token). It over-counts
 * English on purpose so Romanian diacritics and JSON never overflow a declared
 * window (pi/GLM declares 1M; a scorecard candidate may declare far less). It
 * is never reported as a size and never prices money.
 */
const WINDOW_BYTES_PER_TOKEN = 2;

export function estimateWindowTokens(messages: PromptPacket["messages"]): number {
  let bytes = 0;
  for (const message of messages) bytes += Buffer.byteLength(message.content, "utf8");
  return Math.ceil(bytes / WINDOW_BYTES_PER_TOKEN);
}

/** One bounded counter read leniently from a usage object's member, or null. */
function usageCounterIn(details: unknown, key: string): number | null {
  if (typeof details !== "object" || details === null || Array.isArray(details)) return null;
  const value = (details as Readonly<Record<string, unknown>>)[key];
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_USAGE_COUNTER ? value : null;
}

/**
 * Model scorecard §2.3 — the thinking tokens the vendor reported, read LENIENTLY off the RAW usage block: OpenAI's
 * spelling `completion_tokens_details.reasoning_tokens` (DeepInfra, and the relays, which adopt it) or a top-level
 * `reasoning_tokens` — the larger when both are there, exactly as the preview gate charges them (length guidance LG-B,
 * preview_budget_helper.py account_response) — else Anthropic's `output_tokens_details.thinking_tokens` (Haiku, spec
 * 2026-10-12 §4.6). Thinking is already inside `output_tokens` / `completion_tokens`, so reading it changes no charge.
 * `null` means not reported: never a guess and never a default zero, because a vendor that says nothing has not said "none".
 */
export function reportedReasoningTokens(rawUsage: unknown): number | null {
  if (typeof rawUsage !== "object" || rawUsage === null || Array.isArray(rawUsage)) return null;
  const usage = rawUsage as Readonly<Record<string, unknown>>;
  const reported = [usageCounterIn(usage.completion_tokens_details, "reasoning_tokens"), usageCounterIn(usage, "reasoning_tokens")]
    .filter((value): value is number => value !== null);
  return reported.length > 0 ? Math.max(...reported) : usageCounterIn(usage.output_tokens_details, "thinking_tokens");
}

/**
 * Length guidance L27 (INTERFACE §3.1): the input tokens the vendor served from its prompt cache, read off the RAW usage
 * block before the Anthropic reply folds them into `prompt_tokens` (anthropic-messages.ts anthropicUsageAsEngineUsage):
 * DeepInfra's `prompt_tokens_details.cached_tokens`, else a top-level `cached_tokens`, else Anthropic's
 * `cache_read_input_tokens`. Null when not reported. Information only. The gate reads a top-level `cached_tokens` only
 * when `prompt_tokens_details` is an object (preview_budget_helper.py account_response); this reader also takes it
 * alone, so for a vendor that sends only that member the practice table's cached column can differ from the gate's log.
 */
export function reportedCachedInputTokens(rawUsage: unknown): number | null {
  if (typeof rawUsage !== "object" || rawUsage === null || Array.isArray(rawUsage)) return null;
  const usage = rawUsage as Readonly<Record<string, unknown>>;
  return usageCounterIn(usage.prompt_tokens_details, "cached_tokens") ?? usageCounterIn(usage, "cached_tokens")
    ?? usageCounterIn(usage, "cache_read_input_tokens");
}

/**
 * The input tokens the vendor WROTE to its prompt cache (the write premium's tokens), read off the RAW usage block as
 * `reportedCachedInputTokens` reads the ones it read back. Information only: the charge reads the same block on its own
 * (`@debateai/budget`'s cost envelope) and nothing here changes it.
 *  · `total`: Anthropic's and NanoGPT's top-level `cache_creation_input_tokens`, and NanoGPT's and OpenAI's
 *    `prompt_tokens_details.cache_write_tokens` (NanoGPT may send both copies: the larger counts, as the gate requires them
 *    equal). Null when the vendor names none of them: never a guess and never a default zero.
 *  · `oneHour`: of those, the 1-hour writes, only where the vendor splits its write by lifetime (Anthropic's
 *    `cache_creation`, whose two parts add up to the total); null otherwise.
 */
export function reportedCacheWriteTokens(rawUsage: unknown): Readonly<{ total: number | null; oneHour: number | null }> {
  if (typeof rawUsage !== "object" || rawUsage === null || Array.isArray(rawUsage)) return Object.freeze({ total: null, oneHour: null });
  const usage = rawUsage as Readonly<Record<string, unknown>>;
  const reported = [usageCounterIn(usage, "cache_creation_input_tokens"), usageCounterIn(usage.prompt_tokens_details, "cache_write_tokens")]
    .filter((value): value is number => value !== null);
  const total = reported.length > 0 ? Math.max(...reported) : null;
  const fiveMinutes = usageCounterIn(usage.cache_creation, "ephemeral_5m_input_tokens");
  const hour = usageCounterIn(usage.cache_creation, "ephemeral_1h_input_tokens");
  const oneHour = total !== null && fiveMinutes !== null && hour !== null && fiveMinutes + hour === total ? hour : null;
  return Object.freeze({ total, oneHour });
}

/**
 * Length guidance L27: the answer's own tokens, the output count minus the thinking; the output count itself when the
 * thinking is larger (the vendor counted it outside, as the gate's billed_output_tokens reads it). Null when either count
 * is unknown.
 */
export function answerTokensOf(completion: unknown, reasoning: number | null): number | null {
  if (typeof completion !== "number" || !Number.isSafeInteger(completion) || completion < 0 || reasoning === null) return null;
  return reasoning <= completion ? completion - reasoning : completion;
}

/** Length guidance L27: one reply's words by the request's own counter, else `replyWordCount`; null when unknown. Never throws. */
function replyWordsOf(request: ProviderCallRequest, content: string | null, reply: ModelReplyFacts): number | null {
  if (content === null) return null;
  let words: number | null;
  try {
    words = request.actualWordsOf !== undefined ? request.actualWordsOf(content) : replyWordCount(content, reply);
  } catch {
    return null;
  }
  return words !== null && Number.isSafeInteger(words) && words >= 0 && words <= MAX_USAGE_COUNTER ? words : null;
}

/**
 * `echoRequired` (task review fix round 1, finding 2 — fail closed): a CLI relay
 * (`x_thinking_level`) states on every 200 the level it ran at (the relay
 * contract, Task A8), so a level SENT to one must come back verbatim. An API
 * vendor (`reasoning_effort`) never echoes, and there the level sent is the
 * level used. Nothing was sent at DEFAULT_ONLY, so nothing is required back.
 */
type ResolvedThinkingLevel = Readonly<{
  wire: Readonly<Record<string, string>>;
  sent: string;
  echoRequired: boolean;
}>;

/** Model scorecard §2.2: the one body member a requested level becomes, or the refusal. */
function resolveThinkingLevel(
  requested: string | undefined,
  control: OpenAICompatibleGatewayOptions["thinking"],
  providerRef: string
): ResolvedThinkingLevel {
  if (requested === undefined || requested === THINKING_LEVEL_DEFAULT_ONLY) {
    return Object.freeze({ wire: Object.freeze({}), sent: THINKING_LEVEL_DEFAULT_ONLY, echoRequired: false });
  }
  if (!THINKING_LEVEL_TOKEN.test(requested) || control === undefined || !control.levels.includes(requested)) {
    throw new TypedDomainError(
      PROVIDER_THINKING_LEVEL_UNSUPPORTED,
      `${providerRef} cannot set the requested thinking level`
    );
  }
  return Object.freeze({
    wire: Object.freeze({ [control.parameter]: requested }),
    sent: requested,
    echoRequired: control.parameter === "x_thinking_level"
  });
}

/** Model scorecard §2.2: the level a relay says it ran at — a token or DEFAULT_ONLY, else nothing. */
function echoedThinkingLevel(decoded: unknown): string | null {
  if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) return null;
  const value = (decoded as Readonly<Record<string, unknown>>).x_thinking_level;
  if (typeof value !== "string") return null;
  return value === THINKING_LEVEL_DEFAULT_ONLY || THINKING_LEVEL_TOKEN.test(value) ? value : null;
}

/** Model scorecard R4: the relay's typed error marker on a refused call, if any. */
function relayErrorCode(decoded: unknown): string | null {
  if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) return null;
  const value = (decoded as Readonly<Record<string, unknown>>).x_cli_relay_error;
  return typeof value === "string" ? value : null;
}

/**
 * Model scorecard §2.3: ONE token — the pattern 0090's
 * ledger_entry_candidate_id_token CHECK holds, character for character (the
 * scorecard's own identifierText, packages/scorecard/src/schema.ts, after the
 * 0090 fix round 1: the first character is a letter or a digit).
 */
const CANDIDATE_ID_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:@/+-]{0,127}$/u;

/**
 * Model scorecard §2.1/§2.3: the record fields are checked BEFORE anything is
 * sent. The ledger's CHECKs would otherwise refuse the row only after a paid
 * call, and an unrecorded paid call is the one thing this ledger must not have.
 */
function assertProviderCallRecord(request: ProviderCallRequest): void {
  const role = request.modelRole;
  const candidate = request.candidateId;
  const version = request.scorecardVersion;
  const guided = request.guidedWords;
  const ceiling = request.replyWordsCeiling;
  if ((role !== undefined && !isDebateRole(role))
    || (candidate !== undefined && candidate !== null && !CANDIDATE_ID_TOKEN.test(candidate))
    || (version !== undefined && version !== null
      && (!Number.isSafeInteger(version) || version < 1 || version > MAX_USAGE_COUNTER))
    || (guided !== undefined
      && (!Number.isSafeInteger(guided) || guided < 1 || guided > MAX_USAGE_COUNTER))
    || (ceiling !== undefined
      && (!Number.isSafeInteger(ceiling) || ceiling < 1 || ceiling > MAX_USAGE_COUNTER))) {
    throw new TypeError("PROVIDER_CALL_RECORD_INVALID");
  }
}

/** Delay before `attempt` (only attempts after the first back off). */
function providerBackoffMs(attempt: number): number {
  return Math.min(PROVIDER_BACKOFF_BASE_MS * 2 ** (attempt - 2), PROVIDER_BACKOFF_CAP_MS);
}

function realSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, milliseconds); });
}

/** The record of a usable, charged answer is tried this many times, a backoff apart. */
const ANSWER_RECORD_TRIES = 4;

/** The record of a usable answer could not be written: `cause` is why. It never leaves the gateway. */
class AnswerRecordLost extends Error {
  constructor(cause: unknown) { super("PROVIDER_ANSWER_RECORD_LOST", { cause }); this.name = "AnswerRecordLost"; }
}

/**
 * A usable answer is charged before its record is written. When our database refuses that record, the record is tried again, never the AI:
 * asked again, one answer would cost the person two calls. Refused for good, the call leaves no record at all, so its charge is one that no
 * record explains, which the next copy of the debate hands to the site; a FAILED record would say the AI had failed, and leave the charge
 * with the person. A refusal of our own (the debate is being erased) is the same a moment later, so it is not tried again. Before each new
 * try the record is looked for (`answerRecordOf`): it may be written, with only the database's word of it lost.
 */
function answerRecordTriedAgain({ appendLedgerEntry: append, answerRecordOf }: Pick<OpenAICompatibleGatewayOptions, "appendLedgerEntry" | "answerRecordOf">,
  sleep: (milliseconds: number) => Promise<void>)
  : OpenAICompatibleGatewayOptions["appendLedgerEntry"] {
  return async (entry) => {
    if (entry.outcome !== "OK") return append(entry);
    for (let attempt = 1; ; attempt += 1) {
      try {
        const written = attempt === 1 ? null : await answerRecordOf?.(entry);
        return written ?? await append(entry);
      } catch (error) {
        if (attempt >= ANSWER_RECORD_TRIES || error instanceof TypedDomainError) throw new AnswerRecordLost(error);
        await sleep(providerBackoffMs(attempt + 1));
      }
    }
  };
}

const usageCounter = z.number().int().min(0).max(MAX_USAGE_COUNTER);
/**
 * L4-F3 / C-I1 — THE FOUR MEMBERS ARE BOUNDED; THE REST ARE DROPPED, NOT REFUSED.
 *
 * Each counter is still exactly what it was: a non-negative safe integer no
 * larger than 2^31-1, refused by name when it is anything else. What changed is
 * the treatment of a member this engine does not know. `.strict()` refused the
 * whole block for one of them — and OpenAI's `chat/completions` has carried
 * `prompt_tokens_details` and `completion_tokens_details` on every 200 for two
 * years. That refusal did not stop at the acceptance decision: `reportedUsage`
 * is read through this same schema, so a real vendor's answer CHARGED NOTHING,
 * moved neither ceiling, and was retried until the attempt bound was spent —
 * every attempt billed by the vendor and invisible to the ledger (C-I1).
 *
 * Zod STRIPS by default, so the parsed value still carries only the four
 * bounded members: nothing unbounded reaches `raw_artifact.metadata.usage`, and
 * the L4-F3 property the strictness was there for — no unbounded vendor text is
 * persisted from the usage block — is kept by construction rather than by
 * refusing the answer. A malformed COUNTER is still `PROVIDER_USAGE_INVALID`.
 */
const usageSchema = z.object({
  prompt_tokens: usageCounter.optional(),
  completion_tokens: usageCounter.optional(),
  total_tokens: usageCounter.optional(),
  x_cost_usd: z.number().nonnegative().optional()
});

const modelIdSchema = z.string().min(1).max(MAX_PROVIDER_MODEL_CHARS);

/**
 * A model's name as a reply may give it and an answer may be accepted under: a letter or digit, then letters, digits and `. _ - : / @ +`,
 * no space or other character, at most 200 characters (every name the register pins reads so: `claude-haiku-5-5`,
 * `zai-org/GLM-5.3-Flash`, `openai/gpt-6-luna`). A reply with no such name is the vendor's failure, as another model's is: it is
 * never used, and the call ends as a ProviderCallFailedError whose cause is PROVIDER_MODEL_IDENTITY_CHANGED, so the seat's backup is asked.
 */
const PLAIN_MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/u;

/** The team alarm of a reply accepted under the pinned model's name with a build stamp or a provider segment added. */
export const PROVIDER_MODEL_NAME_DIFFERS = "PROVIDER_MODEL_NAME_DIFFERS" as const;
/** The team alarm of a reply that named another model: not used, and the seat's backup is asked. */
export const PROVIDER_MODEL_OTHER_ANSWERED = "PROVIDER_MODEL_OTHER_ANSWERED" as const;

/** Whether a reply's model name is a plain model name (`PLAIN_MODEL_NAME`). */
export function isPlainModelName(model: unknown): model is string {
  return typeof model === "string" && PLAIN_MODEL_NAME.test(model);
}

/** One leading `<provider>/` segment of a model's name (`deepseek-ai/`, `openai/`). */
const PROVIDER_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\//u;
/**
 * One trailing build stamp: a date after `-`, `@` or `:` (`-20251001`, `@2025-10-01`, `:20251001`), a version (`-v2`), or a build
 * number of 4 to 8 digits (`-1017`). Never letters after a colon (`:online`, `:free`, `:thinking` change how a model answers).
 */
const BUILD_STAMP = /(?:[-@:]\d{4}-?\d{2}-?\d{2}|-v\d{1,3}|-\d{4,8})$/u;

/**
 * THE ONE RULE FOR "THE SAME MODEL" (the owner's choice: a vendor that answers under a slightly different name for the same model).
 * The reply's name is the pinned model when it equals it, or when, after taking off one leading `<provider>/` segment that the pinned
 * name does not start with and then one trailing build stamp (`BUILD_STAMP`), it equals the pinned name exactly, case and all. Never
 * the same model: a name that is not a plain model name; a name that is another configured model (`PREVIEW_MODEL_ROWS`) at any step of
 * that reading, as given, with the segment taken off or with the stamp taken off (DeepSeek's "-1017" build is a row of its own, so it
 * never answers for the older row, with a host's segment before it or not); or one that keeps any other suffix.
 */
export function sameModelAsPinned(vendor: unknown, pinned: string): boolean {
  if (vendor === pinned) return true;
  if (!isPlainModelName(vendor)) return false;
  /** Another model we have configured, under exactly this name (the pinned model is not another one). */
  const otherConfigured = (name: string): boolean => name !== pinned && PREVIEW_MODEL_ROWS.some((row) => row.model === name);
  if (otherConfigured(vendor)) return false;
  const segment = PROVIDER_SEGMENT.exec(vendor)?.[0];
  const name = segment !== undefined && !pinned.startsWith(segment) ? vendor.slice(segment.length) : vendor;
  if (otherConfigured(name)) return false;
  if (name === pinned) return true;
  const stamp = BUILD_STAMP.exec(name);
  if (stamp === null) return false;
  const unstamped = name.slice(0, stamp.index);
  return !otherConfigured(unstamped) && unstamped === pinned;
}

/**
 * A reply that named another model than the seat's (`sameModelAsPinned` false). Thrown inside an attempt and turned, once its FAILED
 * row is written, into the vendor's failure (ProviderCallFailedError, with this as its cause), so the seat's backup AI is asked as
 * for any vendor that failed, and the reply is never used. Its code is the model check's own.
 */
class ProviderOtherModelAnswered extends TypedDomainError {
  constructor(readonly ledgerEntryRef: string | null) {
    super("PROVIDER_MODEL_IDENTITY_CHANGED", "The response named another model than the one the seat is pinned to");
    this.name = "ProviderOtherModelAnswered";
  }
}

const responseSchema = z.object({
  id: z.string().min(1),
  model: modelIdSchema,
  usage: usageSchema.nullable().optional(),
  choices: z.array(z.object({
    message: z.object({ content: z.string() }),
    // W10/1: carried, never required — a provider that omits it is still a
    // lawful response, and its absence is recorded as absent rather than as
    // "not truncated".
    finish_reason: z.string().nullable().optional()
  })).min(1)
});

/**
 * W10/1: the finish reason read LENIENTLY, off the decoded body, so a response
 * the strict schema rejects still records why it was cut off. The strict parse
 * happens later and throws; this read must survive it.
 */
const observedFinishReasonSchema = z.object({
  choices: z.array(z.object({ finish_reason: z.string().nullable().optional() }).passthrough()).min(1)
}).passthrough();

/**
 * V-6 fix round 1 / 5c. What the artifact RECORDS as `finish_reason`. An
 * encrypted run's `raw_artifact.metadata_json` accepts only engine tokens
 * (migration 0069), and the vendor writes this string. A value that is already
 * a short token is kept verbatim; any other value becomes
 * `UNRECOGNIZED:sha256:<first 16 hex>` of itself — typed, deterministic, and
 * never the vendor's free text — so one odd vendor string cannot block
 * persisting an artifact whose charge is recorded right after it. The gateway's
 * own decisions (the `length` truncation) still read the observed value.
 */
export function recordableFinishReason(observed: string | null): string | null {
  if (observed === null) return null;
  if (/^[A-Za-z0-9_.:-]{1,64}$/.test(observed)) return observed;
  return `UNRECOGNIZED:sha256:${createHash("sha256").update(observed, "utf8").digest("hex").slice(0, 16)}`;
}

function observedFinishReason(decoded: unknown): string | null {
  const parsed = observedFinishReasonSchema.safeParse(decoded);
  return parsed.success ? parsed.data.choices[0]!.finish_reason ?? null : null;
}

/** Reclaim resume: one recorded reply as the gateway read it — its message content (null: none) and how it ended. */
export type RecordedProviderReply = Readonly<{ content: string | null; reply: ModelReplyFacts }>;

/**
 * Reclaim resume (docs/superpowers/specs/2026-10-14-reclaim-resume-design.md): a RECORDED vendor reply — an attempt's
 * `raw_artifact.raw_text`, the vendor's own bytes, and its `raw_artifact.provider` — read back exactly as this gateway
 * read it when it arrived: an Anthropic reply normalised, the strict body's message content, and its finish reason.
 */
export function readRecordedProviderReply(rawText: string, provider: string): RecordedProviderReply {
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawText);
  } catch {
    decoded = null;
  }
  if (provider === ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND) {
    const native = readAnthropicMessagesReply(decoded);
    if (native.failure) return Object.freeze({ content: null, reply: Object.freeze({ finishReason: null }) });
    decoded = native.normalized;
  }
  const strict = responseSchema.safeParse(decoded);
  return Object.freeze({
    content: strict.success ? strict.data.choices[0]!.message.content : null,
    reply: Object.freeze({ finishReason: observedFinishReason(decoded) })
  });
}

/**
 * Reclaim resume: the content a RECORDED call handed back, rebuilt from its recorded replies, as the gateway decided
 * it. `accepted` is the reply of the call's OK attempt; `answered` is the reply of the attempt right before it when
 * the OK attempt was a repair and that one answered the call's original packet (null otherwise). When `answered` could
 * be patched (`planPatchFollowUp`) and the OK reply merges into it as an accepted answer, the OK attempt was the patch
 * and the merge is the content (`mergePatchReply`); otherwise the OK reply itself, when the step's classifier accepts
 * it. Null when neither holds: the call cannot be replayed and is made again. The classifier runs on the returned
 * content last, as the gateway runs it, so a step that remembers its reading (`rememberingAcceptedReply`) has it.
 *
 * Refused-repair salvage (2026-10-16; pre-flight PF-S2): with the structure readers (`structureReplayReaders`, passed only on
 * a run whose structure-repair route is wired), a call the first copy's gateway rescued or followed up is rebuilt as that
 * gateway decided it. An `answered` reply of class STRUCTURE (measured as the gateway measures it) never got today's
 * patch live: its short follow-up was planned on the object code read from it (the same reader live and here,
 * `structureFollowUpPlan`), so that plan only. An OK reply with no `answered` that the step refuses was code's own rescue
 * of it (`structureSalvage`). Without the readers: today's rebuild.
 */
export function rebuildRecordedCallContent(input: Readonly<{
  accepted: RecordedProviderReply;
  answered: RecordedProviderReply | null;
  classifyContent?: (content: string, reply?: ModelReplyFacts) => ContentClassification;
  structureSalvage?: (content: string, reply: ModelReplyFacts) => StructureSalvaged | null;
  structureFollowUpPlan?: (content: string, reply: ModelReplyFacts) => PatchFollowUpPlan | null;
}>): string | null {
  const { accepted, answered, classifyContent, structureSalvage, structureFollowUpPlan } = input;
  if (accepted.content === null) return null;
  if (classifyContent === undefined) return accepted.content;
  if (answered !== null && answered.content !== null && answered.reply.finishReason !== PROVIDER_FINISH_REASON_LENGTH) {
    const first = classifyContent(answered.content, answered.reply);
    // As the gateway reads it live: a class that cannot be read is no class (never STRUCTURE), so today's patch rebuild.
    let structureClass = false;
    try {
      structureClass = structureFollowUpPlan !== undefined
        && (first.parseStatus === "PARSE_FAILED" || first.parseStatus === "SCHEMA_FAILED")
        && (first.failureClass ?? replyFailureClassOf({ rawText: answered.content, parseStatus: first.parseStatus,
          parseError: first.parseError }, answered.reply)) === "STRUCTURE";
    } catch {
      structureClass = false;
    }
    const plan = structureClass && structureFollowUpPlan !== undefined
      ? structureFollowUpPlan(answered.content, answered.reply)
      : first.parseStatus === "SCHEMA_FAILED"
        ? planPatchFollowUp({ content: answered.content, reply: answered.reply, parseStatus: first.parseStatus, parseError: first.parseError })
        : null;
    const merged = plan === null ? null : mergePatchReply(plan, accepted.content, accepted.reply);
    if (merged !== null && merged.ok && classifyContent(merged.content, accepted.reply).parseStatus === "PARSED") return merged.content;
  }
  if (classifyContent(accepted.content, accepted.reply).parseStatus === "PARSED") return accepted.content;
  // A1's rescue: its salvage runs the step's classifier last, on the content it returns.
  return answered === null && structureSalvage !== undefined ? structureSalvage(accepted.content, accepted.reply)?.content ?? null : null;
}

/**
 * W10/2 (D58 — the outcome is the ticket's, the mechanism is this seat's): the
 * bound a retry asks for after `n` length failures on the same call.
 *
 * At the base a truncation routed to the schema-repair path, which APPENDS a
 * correction and reuses the same bound: attempt 2 had a longer input, the
 * identical `max_tokens`, and the same schema to satisfy — output at least as
 * long as the one just cut. Attempts 2 and 3 were byte-identical requests, so
 * all three calls burned producing one failure, reported as a contract error.
 *
 * The escalation is LINEAR in the number of length failures, so every attempt
 * of a truncating call is distinct and the worst case is bounded by
 * `maxAttempts` (3 attempts → at most 3x the sealed ceiling). The SEALED
 * `tokenCeiling` itself is untouched: this is a per-attempt ask made only after
 * a measured truncation, never a new default.
 */
export function lengthRetryTokenCeiling(sealedTokenCeiling: number, lengthFailures: number): number {
  if (!Number.isInteger(lengthFailures) || lengthFailures < 0) {
    throw new TypeError("PROVIDER_LENGTH_RETRY_FAILURE_COUNT_INVALID");
  }
  return sealedTokenCeiling * (lengthFailures + 1);
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function contentParseStatus(content: string): "PARSED" | "UNPARSED" {
  try {
    JSON.parse(content);
    return "PARSED";
  } catch {
    return "UNPARSED";
  }
}

/** Reads the body through its stream and cancels it the moment the cap is crossed (L4-F3). */
async function readBoundedResponseText(response: Response): Promise<string> {
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_PROVIDER_RESPONSE_BYTES) {
        const refusal = new TypedDomainError(
          "PROVIDER_RESPONSE_TOO_LARGE",
          `Provider response body exceeded ${MAX_PROVIDER_RESPONSE_BYTES} bytes`
        );
        await reader.cancel(refusal);
        throw refusal;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks));
}

/** Typed refusals for an over-long model id or a usage COUNTER outside its bound (L4-F3, C-I1). */
function assertBoundedProviderResponse(decoded: unknown): void {
  if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) return;
  const row = decoded as Readonly<Record<string, unknown>>;
  if (typeof row.model === "string" && !modelIdSchema.safeParse(row.model).success) {
    throw new TypedDomainError(
      "PROVIDER_MODEL_INVALID",
      `Provider model id must be 1..${MAX_PROVIDER_MODEL_CHARS} characters`
    );
  }
  if (row.usage !== undefined && row.usage !== null && !usageSchema.safeParse(row.usage).success) {
    throw new TypedDomainError(
      "PROVIDER_USAGE_INVALID",
      "Provider usage counters must be non-negative integers within the bounded range"
    );
  }
}

function assertJsonObjectResponseCapability(options:OpenAICompatibleGatewayOptions):void {
 if ((options.supportsJsonObjectResponse !== undefined && typeof options.supportsJsonObjectResponse !== "boolean")
  || (options.supportsJsonObjectResponse === true && !isJsonObjectResponseTarget(options.endpoint,options.model)))
  throw new TypedDomainError("PROVIDER_RESPONSE_FORMAT_CAPABILITY_INVALID","Invalid JSON object response capability");
}

/**
 * PR B: the Anthropic wire's construction rules, checked once. A level outside
 * the wire's list, a JSON-object capability, or a credential that is not a bare
 * key would each fail at the vendor on every call, so each is refused here.
 */
function assertGatewayWire(options: OpenAICompatibleGatewayOptions): boolean {
  if (options.adapterKind !== undefined && options.adapterKind !== ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND) {
    throw new TypeError("PROVIDER_ADAPTER_KIND_UNKNOWN");
  }
  if (options.cacheFirstUserTurn !== undefined && (typeof options.cacheFirstUserTurn !== "boolean"
    || (options.cacheFirstUserTurn && options.adapterKind !== ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND))) {
    throw new TypeError("PROVIDER_GATEWAY_CACHE_INVALID");
  }
  const native = options.adapterKind === ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND;
  // A prompt-cache member only where its gate checks that exact form: a reviewed OpenAI-compatible row of that provider.
  if (options.promptCache !== undefined) {
    const reviewed = native ? undefined : previewModelRowForEndpoint(options.endpoint, options.model);
    if (reviewed === undefined || !previewPromptCacheFormFits(reviewed.provider, options.promptCache)) {
      throw new TypeError("PROVIDER_GATEWAY_PROMPT_CACHE_INVALID");
    }
  }
  if (!isAnthropicHostPairing(native, options.endpoint)) {
    throw new TypeError("PROVIDER_ADAPTER_HOST_MISMATCH");
  }
  if (!native) return false;
  if (!isAnthropicThinkingControl(options.thinking)) {
    throw new TypeError("PROVIDER_GATEWAY_THINKING_INVALID");
  }
  if (options.supportsJsonObjectResponse === true) {
    throw new TypedDomainError("PROVIDER_RESPONSE_FORMAT_CAPABILITY_INVALID", "Invalid JSON object response capability");
  }
  assertAnthropicCredentialShape(options.authorizationHeader);
  return true;
}

/** A reply the structure-repair call may copy: its refusal, its artifact and row, and who wrote it. */
type StructureCopySource = Readonly<{
  rejected: RejectedProviderContent;
  rawArtifactRef: string;
  ledgerEntryRef: string;
  reply: ProviderStructureUnrepairedError["reply"];
}>;

/** The pending report of a follow-up's one resend (`ProviderCallRequest.followUpResend`), made once and then dropped. */
type FollowUpResendReport = { report: ((outcome: unknown) => void) | null };
/** What a resend the call never sent reports: a stop or a refusal came before its send. */
const FOLLOW_UP_RESEND_NOT_SENT = Object.freeze(new Error("PROVIDER_FOLLOW_UP_RESEND_NOT_SENT"));
function settleFollowUpResend(resend: FollowUpResendReport, outcome: unknown): void {
  const report = resend.report;
  resend.report = null;
  if (report === null) return;
  try {
    report(outcome);
  } catch {
    // The report is the policy's bookkeeping; it never changes the call.
  }
}

/**
 * 0254: hands a prompt one of our own prompt checks refused (`PROMPT_CHECK_REFUSALS`) to the caller's `refusedPromptRecord`, with the
 * refusal's code. Any other throw, typed or not (a step's page whose text was wiped, a database fault), keeps nothing; a record that
 * fails or throws changes nothing: the caller's refusal passes on.
 */
async function keepRefusedPrompt(request: ProviderCallRequest, packet: PromptPacket, error: unknown): Promise<void> {
  if (request.refusedPromptRecord === undefined || !(error instanceof TypedDomainError) || !PROMPT_CHECK_REFUSALS.has(error.code)) return;
  try {
    await request.refusedPromptRecord.keep(Object.freeze({ code: error.code, callSiteKey: request.callSiteKey, packet }));
  } catch {
    // Keeping the prompt never changes the call.
  }
}

export class OpenAICompatibleProviderGateway implements ProviderGateway {
  readonly #options: OpenAICompatibleGatewayOptions;
  /** PR B: true when this gateway speaks the Anthropic Messages wire. */
  readonly #anthropic: boolean;

  constructor(options: OpenAICompatibleGatewayOptions) {
    /**
     * Task review fix round 1, finding 4 — fail closed. A window that is not a
     * positive whole number (NaN, 0, negative, fractional, Infinity, past the
     * counter bound) makes the wall refuse everything or nothing by accident,
     * with no word said. The target parser refuses it; a programmatic caller
     * is refused here under the same rule.
     */
    if (options.contextWindowTokens !== undefined && !isContextWindowTokens(options.contextWindowTokens)) {
      throw new TypeError("PROVIDER_GATEWAY_CONTEXT_WINDOW_INVALID");
    }
    if (options.maxOutputTokens !== undefined
      && (!Number.isSafeInteger(options.maxOutputTokens) || options.maxOutputTokens < 1)) {
      throw new TypeError("PROVIDER_GATEWAY_MAX_OUTPUT_TOKENS_INVALID");
    }
    assertJsonObjectResponseCapability(options);
    this.#anthropic = assertGatewayWire(options);
    this.#options = { ...options, appendLedgerEntry: answerRecordTriedAgain(options, options.sleepImplementation ?? realSleep) };
  }

  /**
   * Patch follow-up: the short follow-up packet for a refused reply, or null when it cannot go out — the door or the
   * builder refuses it (an answer that contains the boundary marker), the wire cannot say it, or it would not fit the
   * packet cap or the declared window. Null means the step's full re-ask instead; nothing is sent or recorded here.
   * W3-0: the cap and the window are measured on the patch as it would be SENT (`sendable`).
   */
  async #patchPacket(
    packet: PromptPacket, ownReply: string, plan: PatchFollowUpPlan, tokenCeiling: number, thinkingLevel: string,
    sendable: (packet: PromptPacket, tokenCeiling: number) => Promise<boolean>, markMaterial: boolean
  ): Promise<PromptPacket | null> {
    let patch: PromptPacket;
    try {
      patch = buildFramedPatchPrompt(packet, ownReply, plan.locator);
      if (this.#anthropic) {
        anthropicMessagesRequestBody({ model: this.#options.model, maxTokens: tokenCeiling, thinkingLevel, messages: patch.messages, cacheFirstUserTurn: markMaterial });
      }
    } catch (error) {
      if (error instanceof TypedDomainError) return null;
      throw error;
    }
    return await sendable(patch, tokenCeiling) ? patch : null;
  }

  /**
   * The full re-ask of a reply whose form is broken (class STRUCTURE): the packet the wrapper names for it
   * (`structureFollowUps.fullReAsk`), else the step's own (`buildRepairPacket`), through the door. Null when there is none
   * or it cannot go out: the builder or the door refuses it, the wire cannot say it, or it would not fit the packet cap,
   * the declared window or the call's input line. Then the call goes on to the copy call instead of sending a packet that
   * would end it. Nothing is sent or recorded here.
   */
  async #structureReAskPacket(
    request: ProviderCallRequest, rejected: RejectedProviderContent, tokenCeiling: number, thinkingLevel: string,
    sendable: (packet: PromptPacket, tokenCeiling: number) => Promise<boolean>, markMaterial: boolean
  ): Promise<PromptPacket | null> {
    let packet: PromptPacket | null;
    try {
      packet = request.structureFollowUps?.fullReAsk(rejected) ?? request.buildRepairPacket?.(rejected) ?? null;
      if (packet === null) return null;
      assertFramedPrompt(packet);
      if (this.#anthropic) {
        anthropicMessagesRequestBody({ model: this.#options.model, maxTokens: tokenCeiling, thinkingLevel, messages: packet.messages, cacheFirstUserTurn: markMaterial });
      }
    } catch (error) {
      if (error instanceof TypedDomainError) return null;
      throw error;
    }
    return await sendable(packet, tokenCeiling) ? packet : null;
  }

  /**
   * One POST's body with this gateway's prompt-cache member (`promptCache`), or `plain` (today's body) when there is none
   * or no form of it fits. A form fits when its body is within the call's packet cap and, when today's body is within a
   * standard call's size, stays within it too: the member must never refuse a call, nor make a standard call a larger one.
   * The member rides beside the messages, so the prompt's record and its fingerprint (both taken from the packet) are the
   * same with it or without it.
   */
  #withPromptCache(plain: string, wireMessages: PromptPacket["messages"], packetMessages: PromptPacket["messages"],
    chatBody: (messages: unknown, cacheMembers: Readonly<Record<string, unknown>>) => string, packetCap: number): string {
    const form = this.#options.promptCache;
    if (form === undefined) return plain;
    const plainBytes = Buffer.byteLength(plain, "utf8");
    const limit = Math.min(packetCap, plainBytes <= MAX_PROVIDER_REQUEST_PACKET_BYTES ? MAX_PROVIDER_REQUEST_PACKET_BYTES : packetCap);
    for (const variant of promptCacheVariants(form, wireMessages, packetMessages)) {
      const body = chatBody(variant.messages, variant.members);
      if (Buffer.byteLength(body, "utf8") <= limit) return body;
    }
    return plain;
  }

  async call(request: ProviderCallRequest): Promise<ProviderCallResult> {
    // The follow-up's one resend reports its outcome exactly once (`followUpResend`): a resend the call never sent, because
    // a stop or a refusal came first, reports that here, so the policy's busy model is always released.
    const resend: FollowUpResendReport = { report: null };
    try {
      return await this.#call(request, resend);
    } finally {
      settleFollowUpResend(resend, FOLLOW_UP_RESEND_NOT_SENT);
    }
  }

  async #call(request: ProviderCallRequest, resend: FollowUpResendReport): Promise<ProviderCallResult> {
    this.#options.assertNoOpenWriteTransaction();
    assertJsonObjectResponseCapability(this.#options);
    if(request.preferredResponseFormat!==undefined&&request.preferredResponseFormat!=="json_object") throw new TypedDomainError("PROVIDER_RESPONSE_FORMAT_INVALID","Unsupported preferred response format");
    // JSON mode only where the row allows it (supportsJsonObjectResponse), for a story request that asks for it (the story
    // writer and checker). The debate steps never ask: on 2026-10-12 GLM in JSON mode answered a judging call with "{}"
    // and MiMo's quote slip became garbage, so that extension was withdrawn the same day. One value for the whole call,
    // so the patch follow-up and the full re-ask carry the first POST's response_format.
    const responseFormat=request.lane==="story"&&request.preferredResponseFormat==="json_object"&&this.#options.supportsJsonObjectResponse===true?{type:"json_object"} as const:undefined;
    if (!Number.isInteger(request.bound.maxAttempts) || request.bound.maxAttempts < 1) {
      throw new TypeError("CallBound.maxAttempts must be a positive integer");
    }
    if (request.maxAttemptsThisCall !== undefined
      && (!Number.isInteger(request.maxAttemptsThisCall) || request.maxAttemptsThisCall < 1)) {
      throw new TypeError("ProviderCallRequest.maxAttemptsThisCall must be a positive integer");
    }
    if (request.packetByteCap !== undefined && (!Number.isSafeInteger(request.packetByteCap) || request.packetByteCap < 1
      || request.packetByteCap > MAX_PROVIDER_REQUEST_PACKET_BYTES_CEILING)) {
      throw new TypeError("ProviderCallRequest.packetByteCap must be a whole number of bytes, at most 1 MiB");
    }
    if (request.outputTokenCap !== undefined && (!Number.isSafeInteger(request.outputTokenCap) || request.outputTokenCap < 1)) {
      throw new TypeError("ProviderCallRequest.outputTokenCap must be a positive whole number");
    }
    if (request.vendorPacketOf !== undefined && typeof request.vendorPacketOf !== "function") {
      throw new TypeError("ProviderCallRequest.vendorPacketOf must be a function");
    }
    if (request.sentInputTokensBelow !== undefined
      && (!Number.isSafeInteger(request.sentInputTokensBelow) || request.sentInputTokensBelow < 1)) {
      throw new TypeError("ProviderCallRequest.sentInputTokensBelow must be a positive whole number");
    }
    // L26/L29: the call's own caps when the preview names them (the final writers), else today's.
    const packetCap = request.packetByteCap ?? MAX_PROVIDER_REQUEST_PACKET_BYTES;
    const outputCap = request.outputTokenCap ?? this.#options.maxOutputTokens ?? Number.MAX_SAFE_INTEGER;
    /**
     * Preview retry fix, option B (spec 2026-10-11 §1.1): the POSTs of THIS call, decided once and used
     * by both the loop and the repair test below. Without `maxAttemptsThisCall` it is the bound, as
     * today; the field is also honoured when this gateway is called directly, without the counting
     * gateway in front.
     */
    /**
     * Patch follow-up (owner design, 2026-10-12): a call whose SECOND POST was the short patch follow-up may send one
     * more, for the full re-ask, still within `bound.maxAttempts` (on the preview the counting gateway's `remaining`,
     * read off the ledger, so the counting gateway never meets a spent step for it). Hosted and local never set
     * `maxAttemptsThisCall`, so for them this is the bound, as before.
     */
    let patchWasSecondPost = false;
    // LG-A (L32, L33): a routed call follows the routed rule (`structureRepairRouted`); every other call, today's loop.
    const routed = request.structureRepairRouted === true;
    const callAttempts = (): number => {
      // LG-A (L33): a routed call sends at most 2 POSTs in all; the patch's extra POST is never added for it — except
      // R22's judge call (`fullReAskAfterPatch`), whose patch as its second POST leaves room for the one full re-ask.
      const reAsk = patchWasSecondPost && (!routed || request.fullReAskAfterPatch === true) ? 1 : 0;
      const sealed = Math.min(request.bound.maxAttempts, (request.maxAttemptsThisCall ?? request.bound.maxAttempts) + reAsk);
      return routed ? Math.min(2 + reAsk, sealed) : sealed;
    };
    /**
     * V-11 addendum, layer 1 — THE DOOR. Every hand-off in the engine passes
     * through this method, so holding the frame HERE is what makes "no call
     * site can assemble a prompt without the frame" a property of the system
     * rather than of a list of remembered call sites. It runs before the first
     * byte leaves the process and it is re-run on every repair packet below.
     */
    let frame: ReturnType<typeof assertFramedPrompt>;
    try {
      frame = assertFramedPrompt(request.packet);
    } catch (error) {
      await keepRefusedPrompt(request, request.packet, error);
      throw error;
    }
    // The refusal record's names (./refusal-record.ts): the names this step's answer form states, read once, at the first refusal.
    let refusalNames: ReadonlySet<string> | undefined;
    const namesForRefusals = (): ReadonlySet<string> => refusalNames ??= refusalNamesOf(request.packet, request.callSiteKey);
    /**
     * Model scorecard §2.2 (rulings R1, R7) — decided ONCE, before the first
     * byte leaves. The level is the candidate's, the capability is the
     * connection's, and a level this connection did not declare is refused
     * here rather than run silently at some other level. Thrown before the
     * loop, like the frame refusal: nothing was sent, so nothing is ledgered.
     */
    const thinking = resolveThinkingLevel(request.thinkingLevel, this.#options.thinking, request.providerRef);
    // Spec 2026-10-12 §4.4: the repair POSTs' level, decided and refused here too, before the first byte leaves.
    const repairThinking = request.repairThinkingLevel === undefined
      ? thinking : resolveThinkingLevel(request.repairThinkingLevel, this.#options.thinking, request.providerRef);
    /**
     * Length guidance L30 (LG-B; controller ruling PF-B3.9, 2026-10-16): the first user turn's material carries the cache
     * mark only where a cache read can happen: this call may send a second POST, and its repair POSTs run at the call's
     * own effort (Anthropic drops the messages cache whenever the effort changes). A one-POST call (the preview's
     * unrepaired steps; LG-A's structure-repair call, one POST by construction) and a call whose repairs run at the
     * owner's `slip_fix` level when it differs send today's unmarked body, so they never pay the write premium for a read
     * that cannot come. Decided once, before the first byte leaves, so every POST of the call has the same body form.
     */
    const markMaterial = this.#options.cacheFirstUserTurn === true && callAttempts() >= 2 && repairThinking.sent === thinking.sent;
    // Length guidance L25: the answer room is a whole number, and the lower level is refused here, before the first byte.
    const lengthRetry = request.lengthRetry;
    if (lengthRetry !== undefined && (!Number.isSafeInteger(lengthRetry.answerRoomTokens) || lengthRetry.answerRoomTokens < 0)) {
      throw new TypeError("ProviderCallRequest.lengthRetry.answerRoomTokens must be a non-negative whole number");
    }
    const lowerThinking = lengthRetry === undefined || lengthRetry.lowerThinkingLevel === null
      ? null : resolveThinkingLevel(lengthRetry.lowerThinkingLevel, this.#options.thinking, request.providerRef);
    /** L25: set once a cut-off attempt's thinking left the answer no room; this call's length retries then think less. */
    let thinkLess = false;
    /** R1d (PF-D6.5): whether the latest cut-off attempt ran at the lowest level this call can think at. */
    let lastCutOffAtLowestLevel = false;
    const lowestThinking = lowerThinking ?? thinking;
    assertProviderCallRecord(request);
    const callFacts = Object.freeze({
      modelRole: request.modelRole ?? null,
      candidateId: request.candidateId ?? null,
      scorecardVersion: request.scorecardVersion ?? null
    });
    const fetcher = this.#options.fetchImplementation ?? fetch;
    const sleep = this.#options.sleepImplementation ?? realSleep;
    let attemptsMade = 0;
    let packetRefused = false;
    let lastError: unknown;
    let lastOutcome: "TIMED_OUT" | "FAILED" = "FAILED";
    let lastLedgerEntryRef = "PROVIDER_LEDGER_ENTRY_UNRESOLVED";
    let attemptPacket = request.packet;
    /**
     * PR B review: a packet the Anthropic wire cannot say (no user turn first, a final assistant
     * turn, an empty message) is refused HERE, before the loop: nothing is sent, so nothing is
     * ledgered, exactly as the frame refusal above. A later attempt's packet (a repair) that the
     * wire cannot say ends the loop below as exhaustion does, never as an escape mid-attempt.
     */
    if (this.#anthropic) {
      anthropicMessagesRequestBody({ model: this.#options.model, maxTokens: 1, thinkingLevel: thinking.sent, messages: attemptPacket.messages, cacheFirstUserTurn: markMaterial,
        ...(request.sharedFirstFieldCount === undefined ? {} : { sharedFirstFieldCount: request.sharedFirstFieldCount }),
        ...(request.sharedFirstFieldName === undefined ? {} : { sharedFirstFieldName: request.sharedFirstFieldName }) });
    }
    /** W10/2: how many attempts of THIS call were cut off at the bound. */
    let lengthFailures = 0;
    /**
     * Role rotation (spec 2026-10-11 Part 3): how many repair packets this call adopted since the original
     * packet was last sent (a length retry re-sends it and resets this to 0), so above 0 exactly when the
     * accepted reply answered a repair packet.
     */
    let repairAttempts = 0;
    type ContentRefusalRecord = {
      attempts: number;
      parseStatus: ProviderContentRejectionStatus;
      parseError: string;
      rawArtifactRef: string;
      ledgerEntryRef: string;
    };
    let lastContentRejection: ContentRefusalRecord | null = null;

    /**
     * Model scorecard §2.10: whether one attempt fits the declared window. The
     * prompt side is the ONE local estimate (`estimateWindowTokens`: UTF-8
     * bytes / 2, the relays' same rule, R1); the answer side is that attempt's
     * own token bound, because the window must hold both.
     */
    const contextWindowTokens = this.#options.contextWindowTokens;
    const fitsContextWindow = (packet: PromptPacket, tokenCeiling: number): boolean =>
      contextWindowTokens === undefined
        || estimateWindowTokens(packet.messages) + tokenCeiling <= contextWindowTokens;

    /**
     * W3-0 — THE SENT FORM. A packet as recorded (the page references) becomes the packet as sent (the page texts in)
     * only here, once per attempt, just before the attempt is sized and sent; it is checked against the recorded one
     * (./sent-form.ts) and then only measured and put in the body. Without `vendorPacketOf` the recorded packet is sent.
     */
    const vendorPacketOf = request.vendorPacketOf;
    /** R22: what a follow-up's recorded answer turn names (`replyRecord`), by reference: put back only for the vendor. */
    const repliesHandedBack = new Map<string, string>();
    const ownReplyTurn = (rawArtifactRef: string, reply: string): string => {
      if (request.replyRecord === undefined) return reply;
      const ref = request.replyRecord.refOf(rawArtifactRef);
      repliesHandedBack.set(ref, reply);
      return ref;
    };
    /**
     * The vendor's own count of a packet as sent; null with no count or a failed one. Asked once per distinct packet of this call, by
     * its turns, so a caller's guard and the input line below, measuring the same sent form, share one count.
     */
    const counted = new Map<string, Promise<number | null>>();
    const countSent: SentPacketCount = (packet) => {
      const count = this.#options.countInputTokens;
      if (count === undefined) return Promise.resolve(null);
      const key = JSON.stringify(packet.messages);
      let real = counted.get(key);
      if (real === undefined) {
        real = count({ packet, ...(request.sharedFirstFieldCount === undefined ? {} : { sharedFirstFieldCount: request.sharedFirstFieldCount }),
          ...(request.sharedFirstFieldName === undefined ? {} : { sharedFirstFieldName: request.sharedFirstFieldName }) });
        counted.set(key, real);
      }
      return real;
    };
    const sentFormOf = async (recorded: PromptPacket): Promise<PromptPacket> => {
      if (vendorPacketOf === undefined && repliesHandedBack.size === 0) return recorded;
      const filled = vendorPacketOf === undefined ? recorded : await vendorPacketOf(recorded, countSent);
      const sent = repliesHandedBack.size === 0 ? filled : packetWithPageTexts(filled, repliesHandedBack);
      assertSentForm(recorded, sent);
      return sent;
    };
    const underSentLine = async (sent: PromptPacket): Promise<boolean> => {
      if (request.sentInputTokensBelow === undefined) return true;
      const estimate = estimateWindowTokens(sent.messages);
      const over = estimate >= request.sentInputTokensBelow;
      if (this.#options.countInputTokens === undefined || (!over && estimate < ANTHROPIC_TOKEN_COUNT.fromEstimate)) return !over;
      // Bytes are an estimate; near the line, and over it, the vendor's own count decides (the owner's rule: a check of ours must not
      // end paid work it need not end). A failed count (null) leaves the estimate's answer.
      const real = await countSent(sent);
      return real === null ? !over : real < request.sentInputTokensBelow;
    };
    /**
     * Whether a repair packet can go out: its sent form can be made, and fits the packet cap (less the body's other
     * members), the declared window and the call's input line. False sends the call on to its next step; nothing is
     * sent or recorded here.
     */
    const sendable = async (packet: PromptPacket, tokenCeiling: number): Promise<boolean> => {
      let sent: PromptPacket;
      try {
        sent = await sentFormOf(packet);
      } catch (error) {
        if (error instanceof TypedDomainError) return false;
        throw error;
      }
      return Buffer.byteLength(JSON.stringify(sent.messages), "utf8") + PATCH_PACKET_HEADROOM_BYTES <= packetCap
        && fitsContextWindow(sent, tokenCeiling) && await underSentLine(sent);
    };
    /**
     * The full re-ask with the AI's own refused reply as its own earlier turn, right before the step's rejection block
     * (`buildFramedReAskWithOwnReply`), as the short follow-up shows it: the step's re-ask must be this call's first packet and
     * one rejection block, the reply short enough for the re-ask's room (`fullReAskHandsBack`), and the packet so made able to go
     * out (`sendable`). Otherwise the re-ask as the step built it, today's. A reply kept out of the call's records
     * (`replyRecord`) is named by its reference there, as the short follow-up names it; the builder then sees only the
     * reference, so the reply itself is checked here first, as the door checks an answer turn: some text besides blanks, and
     * never the boundary marker.
     */
    const reAskShowingReply = async (reAsk: PromptPacket, reply: Readonly<{ text: string; artifact: string }> | null,
      tokenCeiling: number): Promise<PromptPacket> => {
      if (reply === null || reply.text.trim() === "" || !fullReAskHandsBack(reply.text, tokenCeiling)) return reAsk;
      let shown: PromptPacket | null;
      try {
        if (reply.text.includes(assertFramedPrompt(request.packet).fence)) return reAsk;
        shown = buildFramedReAskWithOwnReply(request.packet, reAsk, ownReplyTurn(reply.artifact, reply.text));
        if (shown !== null && this.#anthropic) {
          anthropicMessagesRequestBody({ model: this.#options.model, maxTokens: tokenCeiling, thinkingLevel: repairThinking.sent,
            messages: shown.messages, cacheFirstUserTurn: markMaterial,
            ...(request.sharedFirstFieldCount === undefined ? {} : { sharedFirstFieldCount: request.sharedFirstFieldCount }),
            ...(request.sharedFirstFieldName === undefined ? {} : { sharedFirstFieldName: request.sharedFirstFieldName }) });
        }
      } catch (error) {
        if (error instanceof TypedDomainError) return reAsk;
        throw error;
      }
      return shown !== null && await sendable(shown, tokenCeiling) ? shown : reAsk;
    };

    /**
     * Patch follow-up: the plan while `attemptPacket` is the patch packet (its reply is merged into the first reply
     * before the step's classifier sees it); whether this call already sent one (one per call); and the first reply's
     * refusal, which the full re-ask after a patch that did not do describes.
     */
    let patchPlan: PatchFollowUpPlan | null = null;
    let patchTried = false;
    let patchedRejection: RejectedProviderContent | null = null;
    /** The first reply's refusal as recorded (its artifact and ledger row): the call's, while a patch was not merged. */
    let patchedRefusal: ContentRefusalRecord | null = null;
    let repairForm: "PATCH" | "FULL" | undefined;
    /**
     * A routed call's reply to the original question whose form was broken, once the same AI was asked again about it: what
     * the copy call copies when the same AI leaves nothing better (its follow-up failed, could not be read, was empty or cut
     * off with no send left). Null on every other call.
     */
    let structureFirst: StructureCopySource | null = null;
    /** What the copy gets if the call ends with the latest refused reply (set at each refusal; null: the call ends refused). */
    let copyCandidate: StructureCopySource | null = null;
    /** The follow-up's one resend after an unbilled refusal (`followUpResend`) was used or given up. */
    let followUpResent = false;
    /**
     * Whether a reply's model is the seat's (`sameModelAsPinned`). A name other than the pinned one alarms the team, once per call:
     * PROVIDER_MODEL_NAME_DIFFERS when it is the same model, PROVIDER_MODEL_OTHER_ANSWERED when it is not (ids and names only).
     * OpenAI's own row answering with its id and a build's date alarms nobody: that is how OpenAI names the model it ran, and
     * every call would raise the same alarm.
     */
    let modelNameAlarmed = false;
    const modelAnswered = (vendorModel: string, rawArtifactRef: string): boolean => {
      const same = sameModelAsPinned(vendorModel, this.#options.model);
      if (vendorModel !== this.#options.model && !openAiDatedName(this.#options.endpoint, this.#options.model, vendorModel) && !modelNameAlarmed) {
        modelNameAlarmed = true;
        teamAlarm(same ? PROVIDER_MODEL_NAME_DIFFERS : PROVIDER_MODEL_OTHER_ANSWERED, { code: "PROVIDER_MODEL_IDENTITY_CHANGED", runId: request.runId,
          callSiteKey: request.callSiteKey, providerRef: request.providerRef, pinnedModel: this.#options.model, vendorModel, rawArtifactRef });
      }
      return same;
    };

    for (let attempt = 1; attempt <= callAttempts(); attempt += 1) {
      // This send answers a follow-up (a short follow-up or a full re-ask), never the original question.
      const followUpAttempt = repairForm !== undefined;
      const attemptTokenCeiling = Math.min(
        lengthRetryTokenCeiling(request.bound.tokenCeiling, lengthFailures),
        outputCap
      );
      /**
       * Task review fix round 1, finding 3. PROVIDER_CONTEXT_WINDOW_EXCEEDED
       * means "this prompt is over this candidate's window", and the picker
       * reads it so (`packages/scorecard/src/picker.ts`). That is only true of
       * attempt 1. A LATER attempt can outgrow a window the original prompt
       * fit — a length retry raises the bound, a repair packet is longer — and
       * then nothing more is sent: the loop ends exactly as exhaustion would,
       * before the backoff and the attempt guard, with no ledger row for an
       * attempt that never happened, and the caller sees the earlier content
       * rejection (or the usual PROVIDER_CALL_FAILED), never the window code.
       */
      // W3-0: this attempt's packet as SENT, made here and measured below; `attemptPacket` stays the recorded form. A later
      // attempt over the call's input line ends the call as one over the window does; the first is refused before
      // anything is sent or recorded.
      let sentPacket: PromptPacket;
      try {
        sentPacket = await sentFormOf(attemptPacket);
      } catch (error) {
        // 0254: the sent form our own check refused (a page reference it cannot place, a frame it does not hold) is handed back to keep.
        await keepRefusedPrompt(request, attemptPacket, error);
        throw error;
      }
      const sentUnderLine = await underSentLine(sentPacket);
      if (attempt > 1 && (!fitsContextWindow(sentPacket, attemptTokenCeiling) || !sentUnderLine)) break;
      if (!sentUnderLine) {
        const overLine = new TypedDomainError(PROVIDER_SENT_INPUT_OVER_LIMIT,
          `${request.providerRef}: this call is sent only under ${String(request.sentInputTokensBelow)} input tokens`);
        await keepRefusedPrompt(request, attemptPacket, overLine);
        throw overLine;
      }
      // Spec 2026-10-12 §4.4: the original packet (and its length retries) runs at the call's level; an adopted repair
      // packet (the patch follow-up or the full re-ask, `repairForm` set, reset by a length retry) at the repair level.
      // Length guidance L25: the original packet's length retries run one level lower once thinking ate the answer's room.
      const attemptThinking = repairForm === undefined ? (thinkLess && lowerThinking !== null ? lowerThinking : thinking) : repairThinking;
      // LG-A (L34): what this attempt sends, recorded on its artifact (reply_form); a structure-repair call is STRUCTURE.
      const attemptReplyForm: ReplyForm = lengthCallStepOf(request.callSiteKey) === "structure_repair" ? "STRUCTURE"
        : repairForm ?? (lengthFailures > 0 ? "LENGTH_RETRY" : "ORIGINAL");
      // L4-F8: back off first, then re-check the ceiling, so the decision to spend an attempt is
      // taken on the freshest state rather than on state read up to a backoff ago.
      if (attempt > 1) await sleep(providerBackoffMs(attempt));
      await request.assertAttemptAllowed?.();
      // The packet cap (L4-F2) is taken on the body actually sent, which carries the
      // per-attempt bound a length retry raised (W10/2).
      // Model scorecard §2.2: with no level asked this is today's three-member
      // body byte for byte; with one, the target's own member carries it.
      // Reviewed sampling (2026-10-12): a reviewed row with its own sampling (Qwen on
      // DeepInfra) carries exactly those members after the level; every other target's
      // body is unchanged (previewSamplingMembers is empty for it).
      // PR B: the Anthropic wire builds its own contract body; a packet it
      // cannot say is refused here, before anything is sent or recorded.
      let anthropicBody: string | undefined;
      if (this.#anthropic) {
        try {
          anthropicBody = anthropicMessagesRequestBody({
            model: this.#options.model,
            maxTokens: attemptTokenCeiling,
            thinkingLevel: attemptThinking.sent,
            messages: sentPacket.messages,
            cacheFirstUserTurn: markMaterial,
            ...(request.sharedFirstFieldCount === undefined ? {} : { sharedFirstFieldCount: request.sharedFirstFieldCount }),
        ...(request.sharedFirstFieldName === undefined ? {} : { sharedFirstFieldName: request.sharedFirstFieldName })
          });
        } catch (error) {
          // Only a later attempt can get here (the first packet was checked before the loop).
          if (attempt > 1 && error instanceof TypedDomainError && error.code === PROVIDER_PACKET_UNSUPPORTED) break;
          throw error;
        }
      }
      const wireMessages = request.sharedFirstFieldName === undefined ? sentPacket.messages
        : sharedFirstChatMessages(sentPacket.messages, request.sharedFirstFieldName, ANTHROPIC_DOSSIER_FIRST_SYSTEM);
      const chatBody = (messages: unknown, cacheMembers: Readonly<Record<string, unknown>>): string => JSON.stringify({
        model: this.#options.model,
        // The answer limit's member name follows the reviewed row (NanoGPT and OpenAI: max_completion_tokens).
        [previewOutputTokensMember(this.#options.endpoint, this.#options.model)]: attemptTokenCeiling,
        ...attemptThinking.wire,
        ...previewSamplingMembers(this.#options.endpoint, this.#options.model),
        messages,
        // OpenAI's own row only: `store: false` and `service_tier: "default"`; every other body is unchanged.
        ...openAiRequiredMembers(this.#options.endpoint, this.#options.model),
        ...(responseFormat===undefined?{}:{response_format:responseFormat}),
        ...cacheMembers
      });
      const body = anthropicBody !== undefined
        ? anthropicBody
        : this.#withPromptCache(chatBody(wireMessages, {}), wireMessages, sentPacket.messages, chatBody, packetCap);
      /**
       * V-28 (DL4-F2) — THE MONEY DECISION, TAKEN BEFORE THE CALL.
       *
       * Vendor usage is only known AFTER the response, so "refuse the call that
       * would cross" is decided on the sum so far plus this call's configured
       * MAXIMUM: the bytes right there in `body`, and the bound this attempt
       * will ask for. Outside the try on purpose — a refusal here is not an
       * attempt that failed, it is an attempt that never happened, so it writes
       * no ledger row and burns nothing of the attempt ceiling, exactly as
       * `assertAttemptAllowed` above does.
       */
      // The caller's own check of this send, on the same facts, before the seam's (`admitAttempt`): refused, nothing is sent.
      await request.admitAttempt?.(Object.freeze({ attempt, callSiteKey: request.callSiteKey, providerRef: request.providerRef,
        requestBytes: Buffer.byteLength(body, "utf8"), completionTokenCeiling: attemptTokenCeiling }));
      const costAdmission = await request.costEnvelope?.assertCallAllowed({
        requestBytes: Buffer.byteLength(body, "utf8"),
        completionTokenCeiling: attemptTokenCeiling,
        // T12-R0: only a map call names a room; every other call's projection is today's two members.
        ...(request.keepRoomMicros === undefined ? {} : { keepRoomMicros: request.keepRoomMicros })
      });
      attemptsMade = attempt;
      const inputHash = digest(JSON.stringify(responseFormat===undefined?attemptPacket:{...attemptPacket,response_format:responseFormat}));
      const attemptId = randomUUID();
      const startedAt = new Date();
      let rawArtifactRef: string | null = null;
      let ledgerRecorded = false;
      // Model scorecard §2.2: the level this attempt ran at, as far as it got. A
      // failure before any body arrived records the level that was sent.
      let attemptThinkingLevel: string = attemptThinking.sent;
      // Pre-flight fix F13: set when the prompt could not be recorded, so the
      // catch below lets that failure leave unsent, unledgered and unretried.
      let promptRecordFailed = false;
      // The caller's process was asked to end before this attempt left: it leaves as a prompt that could not be recorded does.
      let kept = false;
      let sendEnd: ProviderSendEnd = "NOT_WRITTEN";
      let accepted = false;
      // NV-50: how far this attempt got, for the catch's unanswered charge: sent (the line before the fetch), a
      // reply returned, the charge reached and the charge written; and the body's usage block once it was read.
      let sent = false;
      let fetchReturned = false;
      let chargeReached = false;
      let chargeWritten = false;
      let bodyUsage: unknown = undefined;
      try {
        const headers: Record<string, string> = this.#anthropic
          ? anthropicMessagesRequestHeaders(this.#options.authorizationHeader)
          : { "content-type": "application/json" };
        if (!this.#anthropic && this.#options.authorizationHeader !== undefined) {
          headers.authorization = this.#options.authorizationHeader;
        }
        if (Buffer.byteLength(body, "utf8") > packetCap) {
          packetRefused = true;
          throw new TypedDomainError(
            "PROVIDER_PACKET_TOO_LARGE",
            `Provider request packet exceeded ${packetCap} bytes`
          );
        }
        /**
         * Model scorecard §2.10: a declared context window is a wall, checked
         * before the call is sent (`fitsContextWindow` above). The same prompt
         * does not fit one backoff later, so the refusal short-circuits below,
         * after its FAILED ledger row. Only attempt 1 can reach this throw: a
         * later attempt that would not fit ended the loop at its head (fix
         * round 1, finding 3).
         */
        if (!fitsContextWindow(sentPacket, attemptTokenCeiling)) {
          throw new TypedDomainError(
            PROVIDER_CONTEXT_WINDOW_EXCEEDED,
            `${request.providerRef} declares a ${contextWindowTokens}-token context window and this attempt would not fit`
          );
        }
        // Model scorecard §2.3: the exact prompt of THIS attempt, recorded
        // before it leaves and under this attempt's id, so every attempt the
        // ledger shows as sent — a transport failure included — has its prompt
        // on record. A call with no run records none (the support chat).
        // W3-0: the RECORDED form (`attemptPacket`, the page references), never `sentPacket`.
        let promptRecorded = false;
        if (request.runId !== null && this.#options.persistCallPrompt !== undefined) {
          try {
            await this.#options.persistCallPrompt({
              runId: request.runId,
              attemptId,
              promptText: JSON.stringify(attemptPacket.messages),
              messages: attemptPacket.messages
            });
            promptRecorded = true;
          } catch (promptError) {
            promptRecordFailed = true;
            throw promptError;
          }
        }
        const leaving = (): void => { try { request.sendWatch?.leaving(); } catch (error) { kept = true; throw error; } };
        leaving();
        sent = true;
        const deadline = AbortSignal.timeout(request.bound.deadlineMs);
        const init: RequestInit = {
          method: "POST",
          headers,
          signal: request.sendWatch === undefined ? deadline : AbortSignal.any([deadline, request.sendWatch.cut]),
          body
        };
        if (request.sendWatch !== undefined) withAskBeforeSendingAgain(init, leaving);
        // A debate's call whose exact prompt is on record carries the mark (kept-answer-mark.ts): the preview gate may keep
        // its answer if it cannot hand it over, for a later send of these same bytes.
        const response = await fetcher(`${this.#options.endpoint}${this.#anthropic ? ANTHROPIC_MESSAGES_PATH : "/chat/completions"}`,
          promptRecorded ? withKeepUntakenMark(init) : init);
        fetchReturned = true;
        const rawText = await readBoundedResponseText(response);
        let decoded: unknown;
        try {
          decoded = JSON.parse(rawText);
        } catch {
          decoded = null;
        }
        // PR B: the Anthropic reply is read into the shape every line below
        // already reads; `rawText` (the artifact) keeps the vendor's own bytes.
        // Spec 2026-10-12 §4.6: the reader keeps only the engine's three
        // counters, so the vendor's own usage block is kept first, for the
        // thinking-token read below (the charge keeps reading the reshaped one).
        const vendorUsageBlock: unknown = typeof decoded === "object" && decoded !== null && !Array.isArray(decoded)
          ? (decoded as Readonly<Record<string, unknown>>).usage
          : undefined;
        const nativeReply = this.#anthropic ? readAnthropicMessagesReply(decoded) : null;
        if (nativeReply !== null) decoded = nativeReply.normalized;
        const candidate = z.object({ id: z.string(), model: modelIdSchema }).passthrough().safeParse(decoded);
        const observedUsage = z.object({ usage: usageSchema.nullable().optional() })
          .passthrough().safeParse(decoded);
        /**
         * TWO READS OF ONE BLOCK, and the difference is deliberate.
         *
         * `reportedUsage` is what the engine can VOUCH FOR: the strict parse,
         * with a vendor's extra members stripped (C-I1), so what reaches the
         * artifact and the hosted usage requirement is the four bounded
         * counters or nothing. A block that strips to nothing is recorded as
         * `null` rather than as `{}`, which would claim the vendor reported an
         * empty usage block (fix round 1, Minor 7).
         *
         * `rawUsage` is what the vendor SENT, handed to the charge below,
         * because a malformed count does not make a billed call free
         * (Important 1). The charge reads it leniently and falls back to this
         * attempt's own projected maximum for a part it cannot read; the
         * acceptance decision keeps the strict parse and still refuses.
         */
        const parsedUsage = observedUsage.success ? observedUsage.data.usage ?? null : null;
        const reportedUsage = parsedUsage !== null && Object.keys(parsedUsage).length > 0
          ? parsedUsage
          : null;
        const rawUsage: unknown = typeof decoded === "object" && decoded !== null
          && !Array.isArray(decoded)
          ? (decoded as Readonly<Record<string, unknown>>).usage
          : undefined;
        bodyUsage = rawUsage;
        const strict = responseSchema.safeParse(decoded);
        // Model scorecard §2.2/§2.3: a relay says which level it RAN at; an API
        // vendor does not, and then the level sent is the level used. Thinking
        // tokens are read leniently off the RAW block, so the strict
        // four-counter parse above (and every test pinning it) is untouched.
        const echoedLevel = echoedThinkingLevel(decoded);
        const thinkingLevelUsed = echoedLevel ?? attemptThinking.sent;
        const reasoningTokens = reportedReasoningTokens(vendorUsageBlock);
        attemptThinkingLevel = thinkingLevelUsed;
        const finishReason = observedFinishReason(decoded);
        const content = strict.success ? strict.data.choices[0]!.message.content : null;
        const replyFacts: ModelReplyFacts = Object.freeze({ finishReason });
        // Length guidance L27: information only, never a reason to refuse or retry. The cached part of the input as the
        // vendor reported it, and the words this reply wrote.
        const cachedInputTokens = reportedCachedInputTokens(vendorUsageBlock);
        // And what it wrote to the cache (migration 0238), from the same block: information only, never the charge.
        const cacheWrites = reportedCacheWriteTokens(vendorUsageBlock);
        // A reply A1 rescues is counted again on what was accepted (the hook below).
        let attemptWords = replyWordsOf(request, content, replyFacts);
        /**
         * Patch follow-up: what this call hands back when the reply is accepted. The reply itself, except after a
         * merged patch, where it is the first reply with the patch merged in (`mergePatchReply`) — the string the step's
         * own classifier checked, so every caller that reads `content` again reads exactly what was accepted.
         */
        let acceptedContent = content;
        /** Patch follow-up: this attempt was the patch and its reply could not be merged, so the first reply stands. */
        let patchNotMerged = false;
        /** A patch reply that wrote the whole answer again, which the step's own check refused as a whole answer. */
        let wholeAnswerRefusal: Extract<ContentClassification, { parseStatus: "PARSE_FAILED" | "SCHEMA_FAILED" }> | null = null;
        let classifiedContent: ContentClassification | {
          readonly parseStatus: "UNPARSED";
          readonly parseError: null;
        };
        try {
          if (content !== null && patchPlan !== null && request.classifyContent !== undefined) {
            const merged = mergePatchReply(patchPlan, content, replyFacts);
            if (merged.ok) {
              acceptedContent = merged.content;
              classifiedContent = request.classifyContent(merged.content, replyFacts);
            } else {
              patchNotMerged = true;
              classifiedContent = { parseStatus: merged.parseStatus, parseError: merged.parseError };
              /**
               * Owner ruling 2026-10-12: a reply with keys outside the request is most often the whole answer again.
               * The step's own full check reads it as a whole answer, and it is accepted as it is when it passes —
               * saving the full re-ask. When it does not, it stays refused as a patch (its record keeps
               * PATCH_KEY_NOT_REQUESTED) and the first reply stands. The same for a short follow-up to a reply whose form
               * was broken: the whole answer is the most common reply to one.
               */
              if (merged.parseError === PATCH_KEY_NOT_REQUESTED) {
                const whole = request.classifyContent(content, replyFacts);
                if (whole.parseStatus === "PARSED") classifiedContent = whole;
                else wholeAnswerRefusal = whole;
              }
            }
          } else {
            classifiedContent = content === null
              ? { parseStatus: "UNPARSED", parseError: null }
              : request.classifyContent?.(content, replyFacts) ?? {
                  parseStatus: contentParseStatus(content),
                  parseError: null
                };
          }
        } catch (error) {
          classifiedContent = {
            parseStatus: "SCHEMA_FAILED",
            parseError: error instanceof Error ? error.message : String(error)
          };
        }
        /**
         * V-11 addendum, layer 5. SIGNALS, never gates: the scan runs, the
         * result is recorded on the run's artifact, and the call proceeds
         * exactly as it would have. `raw_artifact.metadata` is unconstrained
         * jsonb — the same durable home W10/1 gave `finish_reason` — so no
         * migration is needed and no column constraint has to learn a new word.
         * Constraint 6: the signals carry codes, the code-owned field name and
         * a capped count; never the material and never the answer.
         */
        const tripwires = scanPromptTripwires({
          // W3-0: the material the AI read is the sent form's (the page texts, where an instruction-like page would be).
          frame: sentPacket === attemptPacket ? frame : assertFramedPrompt(sentPacket),
          contractId: frame.contractId,
          answer: content ?? rawText
        });
        // LG-A (L34): a refused reply's class and an accepted reply's repairs, decided before the artifact is written: both
        // are its columns (migration 0120). Codes only. The class reads the text the classifier checked: after a merged
        // patch, the merged reply (its issue paths are the merged reply's), else the reply (Task 11 review, finding 4).
        // A measure is information, never a gate: should reading it throw, the attempt is recorded with none (class null,
        // repairs null), so the billed artifact and its charge below are never lost (Task 11 review, finding 3).
        const truncatedReply = finishReason === PROVIDER_FINISH_REASON_LENGTH;
        let attemptFailureClass: ReplyFailureClass | null = null;
        let attemptRepairs: readonly ModelJsonRepair[] = [];
        try {
          attemptFailureClass =
            classifiedContent.parseStatus === "PARSE_FAILED" || classifiedContent.parseStatus === "SCHEMA_FAILED"
              ? classifiedContent.failureClass ?? replyFailureClassOf({ rawText: acceptedContent ?? content ?? rawText,
                  parseStatus: truncatedReply ? PROVIDER_CONTENT_LENGTH_EXCEEDED : classifiedContent.parseStatus,
                  parseError: classifiedContent.parseError }, replyFacts)
              : truncatedReply && !strict.success ? "CUT_OFF" : null;
          attemptRepairs = classifiedContent.parseStatus === "PARSED" ? contentRepairsOf(classifiedContent) : [];
        } catch {
          attemptFailureClass = null;
          attemptRepairs = [];
        }
        // Refused-repair salvage (2026-10-16, A1): a routed call's reply to the ORIGINAL question (the first POST, or the
        // length retry that sends it again; never a reply to a follow-up packet) of class STRUCTURE, not cut off, is read
        // in code, with no call, before its artifact is written. A rescued reply is accepted here as the original AI's own
        // reply: its artifact PARSED with A1's drops among its repairs and its words counted on what was accepted, its OK
        // row at the call's own key, no structure-repair call. A1 sends nothing, so the routed call's POSTs stay as they
        // were. A throw is no rescue (the reply goes on as it was refused), never a lost artifact. Never a reply to a full
        // re-ask (`repairForm` set), even one whose builder handed back the original packet object.
        if (routed && patchPlan === null && repairForm === undefined && attemptPacket === request.packet && attemptFailureClass === "STRUCTURE"
          && !truncatedReply && content !== null && request.structureSalvage !== undefined) {
          let salvaged: StructureSalvaged | null = null;
          try {
            salvaged = request.structureSalvage(content, replyFacts);
          } catch {
            salvaged = null;
          }
          if (salvaged !== null) {
            acceptedContent = salvaged.content;
            classifiedContent = salvaged.classification;
            attemptFailureClass = null;
            attemptRepairs = contentRepairsOf(salvaged.classification);
            attemptWords = replyWordsOf(request, salvaged.content, replyFacts);
          }
        }
        // The refusal record (migration 0233): what a refused reply broke, in codes and the answer form's own names, read from the
        // refusal before it is sealed with the reply. Information only: a record that cannot be made is none, never a lost artifact.
        let refusalIssues: readonly RefusalIssue[] | null = null;
        try {
          refusalIssues = refusalIssuesOfRefusal({ parseStatus: classifiedContent.parseStatus, parseError: classifiedContent.parseError,
            names: namesForRefusals() });
        } catch {
          refusalIssues = null;
        }
        // R22: a reply that copies passages goes to its own store first, and the record keeps only its name (`replyRecord`).
        const attemptArtifactId = randomUUID();
        const recordedReply = request.replyRecord === undefined ? rawText : await request.replyRecord.store(attemptArtifactId, rawText);
        rawArtifactRef = await this.#options.persistRawArtifact({
          artifactId: attemptArtifactId,
          attemptId,
          runId: request.runId,
          providerRef: request.providerRef,
          provider: this.#anthropic ? ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND : "openai-compatible-http",
          model: candidate.success ? candidate.data.model : this.#options.model,
          maker: this.#options.maker,
          modelVersion: candidate.success ? candidate.data.model : null,
          rawText: recordedReply,
          metadata: {
            status: response.status,
            attempt,
            ...(tripwires.length === 0 ? {} : { prompt_tripwires: tripwires }),
            usage: reportedUsage,
            // W10/1: the reason this completion stopped, recorded on EVERY
            // attempt, so the truncation is durable even though `parse_status`
            // cannot name it (a code token; see recordableFinishReason).
            finish_reason: recordableFinishReason(finishReason),
            // W10/2: the bound this attempt actually asked for. Without it the
            // ledger cannot tell a raised retry from a repeat of the attempt
            // that was just cut off.
            token_ceiling: attemptTokenCeiling
            // Nothing else. For an encrypted run this object stays readable and
            // migration 0069 (V-6) admits only these code / number keys; a key
            // outside them refuses the artifact, and with it the model reply.
            // The debate's language is the RUN's (core.run.argument_language_name,
            // which every call of the run is told to write in), so the artifact
            // reaches it through its run_id rather than carrying a readable copy.
          },
          parseStatus: classifiedContent.parseStatus,
          parseError: request.replyRecord === undefined ? classifiedContent.parseError : null,
          inputHash,
          contractHash: request.contractHash,
          contentHash: digest(recordedReply),
          thinkingTokens: reasoningTokens,
          cachedInputTokens,
          cacheWriteTokens: cacheWrites.total,
          cacheWriteOneHourTokens: cacheWrites.oneHour,
          actualWords: attemptWords,
          guidedWords: request.guidedWords ?? null,
          replyForm: attemptReplyForm,
          replyRepairs: attemptRepairs.length === 0 ? null : attemptRepairs,
          replyFailureClass: attemptFailureClass,
          ...(refusalIssues === null ? {} : { refusalIssues })
        });
        /**
         * V-28 / I4 — THE CHARGE, at the one point every attempt with a body
         * passes through, and BEFORE any decision the engine takes about that
         * body. The vendor has already billed for this call; whether the engine
         * goes on to accept, refuse or retry it changes nothing about the money.
         * It sits after `persistRawArtifact` so a charge is never recorded
         * against a call the ledger cannot show.
         *
         * An answer the preview gate kept (its caller had gone) and handed to a later send of the same bytes arrives here as
         * any reply, with the vendor's own usage: it is charged here once, at the real figure, and the gate added nothing to
         * its own pot for it. When the earlier send was already charged as unanswered (`recordUnanswered`, which no person
         * pays), that row stays, as the spend ledger never changes a row: the site's own books then count that one vendor
         * bill twice, its estimate and its real figure. That rare double count is accepted: the person pays once.
         */
        chargeReached = true;
        await request.costEnvelope?.recordCall({
          providerRef: request.providerRef,
          usage: rawUsage,
          ...(costAdmission === undefined ? {} : {admission:costAdmission}),
          // The SAME two facts `assertCallAllowed` decided against above, so a
          // charge that falls back to the projection can never exceed what the
          // per-run gate already admitted for this attempt.
          projection: {
            requestBytes: Buffer.byteLength(body, "utf8"),
            completionTokenCeiling: attemptTokenCeiling
          },
          attemptId,
          // A whole answer given in place of the patch is judged as the whole answer it is.
          ...(sitePaysFor(wholeAnswerRefusal ?? classifiedContent) ? { sitePays: true as const } : {})
        });
        chargeWritten = true;
        /**
         * Model scorecard R4: a subscription tool at its usage cap answers 429
         * with the relay's typed marker. The cap is still there one backoff
         * later, so this is NOT retried: the loop stops below and the caller
         * sees PROVIDER_CALL_FAILED with the cap as its `cause` (pre-flight
         * ruling F11), which the runner's seat caller turns into an immediate
         * switch. A bare 429 (a vendor's rate limit) stays a retried transport
         * failure, exactly as before.
         */
        if (response.status === 429 && relayErrorCode(decoded) === CLI_RELAY_USAGE_CAP) {
          throw new TypedDomainError(
            PROVIDER_USAGE_CAP,
            `${request.providerRef} reported that its subscription usage cap is reached`
          );
        }
        /**
         * R1 (pre-flight fix F1): a relay refuses a window or a level with its
         * own typed marker (A8). Both are the gateway's own refusals under
         * another name, the same one backoff later, so they short-circuit
         * below, unwrapped — never a retried transport failure, never a reason
         * to move a seat to its backup.
         */
        if (response.status === 413 && relayErrorCode(decoded) === CLI_RELAY_CONTEXT_WINDOW_EXCEEDED) {
          throw new TypedDomainError(
            PROVIDER_CONTEXT_WINDOW_EXCEEDED,
            `${request.providerRef} refused the prompt: it does not fit the relay's declared context window`
          );
        }
        if (response.status === 400 && relayErrorCode(decoded) === CLI_RELAY_THINKING_LEVEL_UNSUPPORTED) {
          throw new TypedDomainError(
            PROVIDER_THINKING_LEVEL_UNSUPPORTED,
            `${request.providerRef} refused the requested thinking level`
          );
        }
        if (!response.ok) throw new Error(`PROVIDER_HTTP_STATUS_${response.status}`);
        /**
         * Model scorecard §2.2: the identity check's mirror for the level. A
         * relay that ran a requested level at another one produced an answer
         * from a candidate the scorecard did not pick. Nothing is compared
         * when no level was asked; then the relay's own level is recorded.
         *
         * Task review fix round 1:
         *  · finding 1 — decided HERE, on the raw body, before the content
         *    classifier and the strict response parse, so a wrong-level answer
         *    is never repaired, length-retried or retried as a transport
         *    failure; it is one FAILED row and CHANGED, like the other
         *    short-circuits.
         *  · finding 2 — fail closed: a relay that was SENT a level and does
         *    not echo it verbatim (no echo, a malformed one, DEFAULT_ONLY or
         *    another level) is CHANGED. A vendor never echoes, so there only a
         *    different echo is a change.
         */
        if (attemptThinking.sent !== THINKING_LEVEL_DEFAULT_ONLY
          && (attemptThinking.echoRequired
            ? echoedLevel !== attemptThinking.sent
            : echoedLevel !== null && echoedLevel !== attemptThinking.sent)) {
          throw new TypedDomainError(
            PROVIDER_THINKING_LEVEL_CHANGED,
            `${request.providerRef} was asked for thinking level ${attemptThinking.sent} and did not report running at it`
          );
        }
        assertBoundedProviderResponse(decoded);
        /**
         * V-28 — THE HOSTED REQUIREMENT, asked only of a SUCCESSFUL completion.
         *
         * The CHARGE is taken earlier, right after the artifact is recorded
         * (I4): a 200 the engine then refuses — an over-long model id, a
         * malformed usage counter — was still billed by the vendor, so charging
         * here missed real money. This check stays here, after
         * `assertBoundedProviderResponse`, so a malformed usage block is still
         * named PROVIDER_USAGE_INVALID rather than collapsed into "the vendor
         * reported nothing", and after the `!response.ok` throw so an error page
         * stays a transport failure.
         *
         * Two corrections this comment used to get wrong:
         *  · C-I1: an UNKNOWN member of the usage block is no longer a refusal
         *    at all. It is stripped, the four counters are charged, and the
         *    answer is accepted — which is what a vendor's real 200 looks like.
         *  · Important 1: a MALFORMED COUNTER is charged (from the raw block,
         *    falling back to this attempt's projected maximum) and is NOT
         *    retried — the refusal short-circuits the attempt loop below. One
         *    billed call, one ledger row, one typed stop.
         */
        await request.costEnvelope?.assertUsageReported({
          providerRef: request.providerRef,
          usage: reportedUsage
        });
        /**
         * PR B: a refusal or an unusable reply (a tool call), raised only now —
         * after the artifact, the charge, the bounded-response check and the
         * hosted usage requirement — so its usage is always recorded and judged
         * first, exactly as a usable reply's is (review fix, 2026-10-10). The
         * model-identity check stays below, after these as before.
         */
        if (nativeReply?.failure) throw nativeReply.failure;
        // W10/1: a refusal that arrived with `finish_reason: "length"` is a
        // TRUNCATION, and it is named as one. The classifier's own verdict
        // (PARSE_FAILED on a half-written object) describes the symptom; the
        // finish reason describes the cause, and only the cause is actionable.
        //
        // W10 fix round 1 (F7): the truncation WINS even when the cut landed
        // before a body the strict response schema will accept. Previously that
        // case fell through to `responseSchema.parse`, which threw and surfaced
        // as PROVIDER_CALL_FAILED — a transport-shaped name for a length
        // failure, which is the very confusion this ticket exists to remove.
        const truncated = finishReason === PROVIDER_FINISH_REASON_LENGTH;
        const contentRejection: {
          readonly parseStatus: ProviderContentRejectionStatus;
          readonly parseError: string;
        } | null =
          classifiedContent.parseStatus === "PARSE_FAILED" || classifiedContent.parseStatus === "SCHEMA_FAILED"
            ? {
                parseStatus: truncated ? PROVIDER_CONTENT_LENGTH_EXCEEDED : classifiedContent.parseStatus,
                parseError: classifiedContent.parseError
              }
            : truncated && !strict.success
              ? {
                  parseStatus: PROVIDER_CONTENT_LENGTH_EXCEEDED,
                  parseError: "The completion was cut off at the token bound before a parseable response body"
                }
              : null;
        if (request.classifyContent !== undefined && contentRejection !== null) {
          const ledgerEntryRef = await this.#options.appendLedgerEntry({
            attemptId,
            runId: request.runId,
            actionKind: "MODEL_CALL",
            callSiteKey: request.callSiteKey,
            subjectItemId: request.subjectItemId,
            stanceAtAction: "UNASSIGNED",
            outcome: "FAILED",
            ...callFacts,
            thinkingLevel: thinkingLevelUsed,
            inputHash,
            contractHash: request.contractHash,
            actorRef: request.providerRef,
            rawArtifactRef,
            startedAt,
            finishedAt: new Date()
          });
          ledgerRecorded = true;
          sendEnd = "RECORDED";
          // A refused reply is still the vendor's answer: the follow-up's resend, when this was it, was answered.
          settleFollowUpResend(resend, null);
          /**
           * Patch follow-up: a patch reply that could not be merged (PATCH_KEY_NOT_REQUESTED, PATCH_EMPTY,
           * PATCH_NOT_AN_OBJECT) changed nothing — the first reply still stands — so if the call ends here, its refusal is
           * that reply's. The steps read this code: the writer's citation codes end its round with no draft, never a
           * FAILED run (Task M4 I-1). This attempt's own artifact and ledger row above keep the patch's own code.
           */
          lastContentRejection = patchNotMerged && patchedRefusal !== null
            ? { ...patchedRefusal, attempts: attempt }
            : {
                attempts: attempt,
                parseStatus: contentRejection.parseStatus,
                parseError: contentRejection.parseError,
                rawArtifactRef,
                ledgerEntryRef
              };
          /**
           * The last step for a reply whose form is broken: what the copy call gets if the call ends with this reply, so such a
           * reply is never a dead end. Only when the same AI was asked again about a reply to the original question whose
           * form was broken (`structureFirst`) and its follow-up gave nothing usable: an answer that could not be merged or
           * read (keys not asked for, no object, an empty one), an empty reply, or one cut off (should no send be left). Then
           * the best reply the call has: the follow-up's whole answer when it wrote one that is itself broken in form, else the
           * first reply. A follow-up refused for what it says ends the call refused (a copy cannot change what a reply says),
           * and a reply broken in form is the STRUCTURE branch's below.
           */
          copyCandidate = null;
          if (routed && structureFirst !== null && followUpAttempt
            && (patchNotMerged || attemptFailureClass === "EMPTY" || contentRejection.parseStatus === PROVIDER_CONTENT_LENGTH_EXCEEDED)) {
            let wholeAnswerClass: ReplyFailureClass | null = null;
            try {
              wholeAnswerClass = wholeAnswerRefusal === null ? null : wholeAnswerRefusal.failureClass ?? replyFailureClassOf({
                rawText: content ?? rawText, parseStatus: wholeAnswerRefusal.parseStatus, parseError: wholeAnswerRefusal.parseError }, replyFacts);
            } catch {
              wholeAnswerClass = null;
            }
            copyCandidate = wholeAnswerRefusal !== null && wholeAnswerClass === "STRUCTURE" && content !== null && candidate.success
              && sameModelAsPinned(candidate.data.model, this.#options.model)
              ? Object.freeze({ rejected: Object.freeze({ rawText: content, parseStatus: wholeAnswerRefusal.parseStatus,
                  parseError: wholeAnswerRefusal.parseError, failureClass: "STRUCTURE" as const }), rawArtifactRef, ledgerEntryRef,
                  reply: Object.freeze({ provider: this.#anthropic ? ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND : "openai-compatible-http" as const,
                    model: candidate.data.model, maker: this.#options.maker, modelVersion: candidate.data.model,
                    thinkingLevel: thinkingLevelUsed, reasoningTokens }) })
              : structureFirst;
          }
          if (contentRejection.parseStatus === PROVIDER_CONTENT_LENGTH_EXCEEDED) {
            // W10/2: a truncation is NOT repaired by asking again for the same
            // thing. Appending a correction is strictly counterproductive here
            // — it lengthens the input the model must re-read while the output
            // it owes stays the same — so the next attempt re-sends the
            // ORIGINAL packet under a raised bound.
            lengthFailures += 1;
            // R1d (PF-D6.5): read before `thinkLess` changes, so it names the level THIS attempt ran at.
            lastCutOffAtLowestLevel = attemptThinking === lowestThinking;
            // Length guidance L25 (spec 2026-10-15 §3.3): the vendor's own count shows thinking used more than the allowance
            // minus the answer's room, so the retry thinks one level lower (once; a call already at its lowest stays).
            if (lowerThinking !== null && reasoningTokens !== null
              && reasoningTokens > attemptTokenCeiling - lengthRetry!.answerRoomTokens) thinkLess = true;
            attemptPacket = request.packet;
            patchPlan = null;
            repairForm = undefined;
            // Role rotation, Task 12: the original packet goes out again, so a repair adopted before
            // it no longer describes the reply that is finally accepted. Count afresh from here.
            repairAttempts = 0;
          } else if (routed && attemptFailureClass === "STRUCTURE") {
            /**
             * A reply whose FORM is broken, cheapest repair first: code's salvage has read it (above, on a reply to the
             * original question). Then the SAME AI is asked again while the call has a send left, starting with this
             * call's own first bytes so the vendor's cache is read: the short follow-up on the object code read from a reply
             * to the original question (`structureFollowUps.patchPlan`, once per call), else the full re-ask (a judge call's
             * third send after its patch included). Only a reply still of class STRUCTURE when no send is left, or when no
             * follow-up can go out, ends the call here, for the copy call (withStructureRepair). The copy copies THIS reply
             * (after a merged patch: the object it was merged into), whose artifact and row are the call's last at its key,
             * so the copy's row pairs with exactly this call (`structureRepairAnsweredSql`). A call that may send only once
             * gets no copy and ends refused, as it always did: the start estimate counts no copy for it.
             */
            // The copy takes its author from this reply, so the model check the accept path runs below is run here first, with the
            // same rule (its FAILED row is already written): the same model under a stamped name goes on and alarms the team; any
            // other model ends the call as the vendor's failure, so the seat's backup is asked.
            if (!candidate.success || !modelAnswered(candidate.data.model, rawArtifactRef)) throw new ProviderOtherModelAnswered(ledgerEntryRef);
            const rejected: RejectedProviderContent = { rawText: acceptedContent ?? content ?? rawText,
              parseStatus: contentRejection.parseStatus, parseError: contentRejection.parseError, failureClass: "STRUCTURE" };
            const thisReply: StructureCopySource = Object.freeze({ rejected, rawArtifactRef, ledgerEntryRef,
              reply: Object.freeze({ provider: this.#anthropic ? ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND : "openai-compatible-http" as const,
                model: candidate.data.model, maker: this.#options.maker, modelVersion: candidate.data.model,
                thinkingLevel: thinkingLevelUsed, reasoningTokens }) });
            const answeredOriginal = attemptPacket === request.packet;
            const answeredPatch = patchPlan !== null;
            patchPlan = null;
            if (attempt < callAttempts()) {
              let plan: PatchFollowUpPlan | null = null;
              if (request.structureFollowUps !== undefined && !patchTried && attemptPacket === request.packet && content !== null) {
                try {
                  plan = request.structureFollowUps.patchPlan(content, replyFacts);
                } catch {
                  plan = null; // a plan that cannot be made is none: the full re-ask asks instead
                }
              }
              const patch = plan === null ? null : await this.#patchPacket(request.packet, ownReplyTurn(rawArtifactRef, content!), plan,
                attemptTokenCeiling, repairThinking.sent, sendable, markMaterial);
              if (plan !== null && patch !== null) {
                if (answeredOriginal) structureFirst = thisReply;
                attemptPacket = patch;
                patchPlan = plan;
                patchTried = true;
                if (attempt === 1) patchWasSecondPost = true;
                patchedRejection = rejected;
                patchedRefusal = {
                  attempts: attempt,
                  parseStatus: contentRejection.parseStatus,
                  parseError: contentRejection.parseError,
                  rawArtifactRef,
                  ledgerEntryRef
                };
                repairForm = "PATCH";
                repairAttempts += 1;
                continue;
              }
              // After a patch that did not do, the full re-ask describes the first reply's refusal, as for any other class.
              const reAsk = await this.#structureReAskPacket(request, answeredPatch && patchedRejection !== null ? patchedRejection : rejected,
                attemptTokenCeiling, repairThinking.sent, sendable, markMaterial);
              if (reAsk !== null) {
                if (answeredOriginal) structureFirst = thisReply;
                // The re-ask shows the AI the reply its refusal describes (the first reply, after a patch that did not do).
                attemptPacket = await reAskShowingReply(reAsk, answeredPatch && patchedRejection !== null && patchedRefusal !== null
                  ? { text: patchedRejection.rawText, artifact: patchedRefusal.rawArtifactRef }
                  : content === null ? null : { text: content, artifact: rawArtifactRef }, attemptTokenCeiling);
                repairForm = "FULL";
                repairAttempts += 1;
                continue;
              }
            }
            if (callAttempts() < 2) break;
            // A merged object has no stored reply of its own: on a call that keeps replies out of its records (`replyRecord`),
            // whose copy names the reply it copies by that store, the copy copies the first reply, which the store holds whole.
            const source = answeredPatch && request.replyRecord !== undefined && structureFirst !== null ? structureFirst : thisReply;
            throw new ProviderStructureUnrepairedError(source.rejected, attempt, source.rawArtifactRef, source.ledgerEntryRef, source.reply,
              repairAttempts);
          } else if (request.buildRepairPacket !== undefined) {
            const answeredPatch = patchPlan !== null;
            patchPlan = null;
            /**
             * Patch follow-up (owner design, 2026-10-12), step (2): a reply to the ORIGINAL packet that decoded to an
             * object and failed its check at named members gets the short follow-up first — the same packet object,
             * then the model's own answer as its own turn, then only the failing machine paths (once per call). A
             * reply that cannot be patched, and a patch that did not do, get the step's full re-ask (step 3), which
             * describes the first reply's refusal.
             */
            const planned = !patchTried && attemptPacket === request.packet && content !== null && attempt < callAttempts()
              ? planPatchFollowUp({ content, reply: replyFacts, parseStatus: contentRejection.parseStatus, parseError: contentRejection.parseError })
              : null;
            // LG-A (L33): a routed call's short follow-up says in plain words what is missing.
            const plan = planned !== null && routed
              ? Object.freeze({ ...planned, locator: Object.freeze({ ...planned.locator,
                  reason: contentFollowUpReasonOf(contentRejection.parseError, planned.locator.code, attemptFailureClass ?? undefined) }) })
              : planned;
            const patch = plan === null ? null : await this.#patchPacket(request.packet, ownReplyTurn(rawArtifactRef, content!), plan, attemptTokenCeiling, repairThinking.sent, sendable, markMaterial);
            if (plan !== null && patch !== null) {
              attemptPacket = patch;
              patchPlan = plan;
              patchTried = true;
              if (attempt === 1) patchWasSecondPost = true;
              patchedRejection = { rawText: content!, parseStatus: contentRejection.parseStatus, parseError: contentRejection.parseError };
              patchedRefusal = {
                attempts: attempt,
                parseStatus: contentRejection.parseStatus,
                parseError: contentRejection.parseError,
                rawArtifactRef,
                ledgerEntryRef
              };
              repairForm = "PATCH";
              repairAttempts += 1;
            } else if (attempt < callAttempts()) {
              const repair = request.buildRepairPacket(answeredPatch && patchedRejection !== null ? patchedRejection : {
                // `content` is the strict parse's, or the raw body when the cut
                // landed before one existed. Either way it is what arrived.
                rawText: content ?? rawText,
                parseStatus: contentRejection.parseStatus,
                parseError: contentRejection.parseError,
                // LG-A (L33): the step's own builder turns the class into the plain-word reason (schemaFailureLocator).
                ...(routed && attemptFailureClass !== null ? { failureClass: attemptFailureClass } : {})
              });
              // The repair path is the one that used to carry the model's own
              // rejected output back into the instruction compartment. It goes
              // through the same door as the first packet, with no exception.
              assertFramedPrompt(repair);
              // A routed call with a reply for the copy sends no re-ask that would not fit (the packet cap, the window, the
              // input line), as for a reply whose form is broken: nothing is sent, and the copy, whose own packet is small,
              // copies that reply.
              if (routed && copyCandidate !== null && !await sendable(repair, attemptTokenCeiling)) {
                throw new ProviderStructureUnrepairedError(copyCandidate.rejected, attempt, copyCandidate.rawArtifactRef,
                  copyCandidate.ledgerEntryRef, copyCandidate.reply, repairAttempts);
              }
              // The re-ask shows the AI the reply its refusal describes (the first reply, after a patch that did not do).
              attemptPacket = await reAskShowingReply(repair, answeredPatch && patchedRejection !== null && patchedRefusal !== null
                ? { text: patchedRejection.rawText, artifact: patchedRefusal.rawArtifactRef }
                : content === null ? null : { text: content, artifact: rawArtifactRef }, attemptTokenCeiling);
              repairForm = "FULL";
              repairAttempts += 1;
            }
          }
          continue;
        }
        lastContentRejection = null;
        const responseJson = responseSchema.parse(decoded);
        /**
         * L4-F10: the model the provider SAYS answered, before the call can be recorded as OK. The artifact already records that
         * name as the vendor gave it (`model`/`modelVersion`, the DR-115 lineage), never the pinned one, and so does every answer
         * built from this result. The pinned model under a stamped name (`sameModelAsPinned`) is accepted under the vendor's own
         * name and alarms the team (PROVIDER_MODEL_NAME_DIFFERS). Any other model is never used: a gate that fell back to another
         * company's model must not count as the seat's, nor as "a second AI from another company". The call ends as the vendor's
         * failure after its FAILED row, so the seat's backup AI is asked, and the team is alarmed (PROVIDER_MODEL_OTHER_ANSWERED).
         */
        if (!modelAnswered(responseJson.model, rawArtifactRef)) throw new ProviderOtherModelAnswered(null);
        accepted = true;
        const ledgerEntryRef = await this.#options.appendLedgerEntry({
          attemptId,
          runId: request.runId,
          actionKind: "MODEL_CALL",
          callSiteKey: request.callSiteKey,
          subjectItemId: request.subjectItemId,
          stanceAtAction: "UNASSIGNED",
          outcome: "OK",
          ...callFacts,
          thinkingLevel: thinkingLevelUsed,
          inputHash,
          contractHash: request.contractHash,
          actorRef: request.providerRef,
          rawArtifactRef,
          startedAt,
          finishedAt: new Date()
        });
        ledgerRecorded = true;
        sendEnd = "RECORDED";
        settleFollowUpResend(resend, null);
        return {
          rawArtifactRef,
          ledgerEntryRef,
          // Patch follow-up: the merged answer after a patch; otherwise the reply, exactly as before.
          content: acceptedContent ?? responseJson.choices[0]!.message.content,
          provider: this.#anthropic ? ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND : "openai-compatible-http",
          model: responseJson.model,
          maker: this.#options.maker,
          modelVersion: responseJson.model,
          thinkingLevel: thinkingLevelUsed,
          reasoningTokens,
          answerTokens: answerTokensOf(responseJson.usage?.completion_tokens, reasoningTokens),
          cachedInputTokens,
          // A merged patch is the first reply with the patch in it: its words are counted on what was accepted.
          actualWords: acceptedContent === content ? attemptWords
            : replyWordsOf(request, acceptedContent ?? responseJson.choices[0]!.message.content, replyFacts),
          repairAttempts,
          ...(repairAttempts > 0 && repairForm !== undefined ? { repairForm } : {})
        };
      } catch (error) {
        // The follow-up's resend, when this was it, ended here.
        settleFollowUpResend(resend, error);
        /**
         * Pre-flight fix F13: the prompt record could not be written (a database
         * or erasure-barrier refusal), so this attempt was never sent and no
         * vendor was asked. It is neither a FAILED model call nor a transport
         * failure: no ledger row, no retry, and the error leaves unwrapped, so
         * a seat never reads it as a reason to switch to its backup.
         */
        if (promptRecordFailed || kept) throw error;
        const cut = sent && !chargeReached && request.sendWatch?.cut.aborted === true;
        // NV-50: an attempt that left, may have been billed and was never charged is charged now (its usage, else its
        // projected maximum), before the ledger row and before the next attempt's admission, which then sees it.
        let unansweredUnrecorded = false;
        let unansweredRecorded = false;
        if (sent && !chargeReached && request.costEnvelope?.recordUnanswered !== undefined
          && (mayHaveBeenBilled(error, fetchReturned) || (cut && gateReplyLost(error)))) {
          try {
            await request.costEnvelope.recordUnanswered({
              providerRef: request.providerRef,
              usage: bodyUsage,
              ...(costAdmission === undefined ? {} : { admission: costAdmission }),
              projection: { requestBytes: Buffer.byteLength(body, "utf8"), completionTokenCeiling: attemptTokenCeiling },
              attemptId,
              ...(cut ? { sitePays: true as const } : {})
            });
            unansweredRecorded = true;
          } catch {
            unansweredUnrecorded = true;
          }
        }
        // Cut by the end of its own process: no failure of the AI, so no record that says so. The next copy finds the step unanswered.
        if (cut) {
          sendEnd = unansweredRecorded ? "CUT_CHARGED" : "CUT";
          throw error;
        }
        /**
         * The refusals below are OURS, not the transport's, and none of them is
         * repaired by asking again — so each propagates untouched instead of
         * being absorbed into a retry loop and re-emerging as
         * PROVIDER_CALL_FAILED after the ceiling is spent.
         *
         *  · a FRAME refusal: the packet was never sent, and the caller has to
         *    see which containment rule its builder broke.
         *  · a MODEL IDENTITY change (review item 8): another model answered.
         *    Retrying it was three real calls, three artifacts and three ledger
         *    rows for an answer that cannot become correct; it now ends as the
         *    vendor's failure (ProviderOtherModelAnswered), so a backup is asked.
         *  · a MALFORMED USAGE COUNTER (Important 1): a vendor that answered
         *    `completion_tokens: 300.5` answers the same way one backoff later.
         *    Retrying it was three billed calls to reach one refusal — and,
         *    before this round, three billed calls charged as nothing.
         *  · V-28: a MONEY refusal from the cost-envelope seam. A ceiling that
         *    is already reached is still reached one backoff later, and a vendor
         *    that reported no usage will report none again, so retrying either
         *    only spends the attempt ceiling to arrive at the same refusal —
         *    under a name (PROVIDER_CALL_FAILED) that hides which control spoke.
         */
        const shortCircuit = error instanceof TypedDomainError
          && (error.code.startsWith("PROMPT_FRAME_")
            || error.code === "PROVIDER_MODEL_IDENTITY_CHANGED"
            || error.code === "PROVIDER_USAGE_INVALID"
            // Model scorecard: a level run at another level, a level or a
            // prompt the relay refused, and a prompt that cannot fit the
            // declared window are each the same one backoff later (R1, F1).
            || error.code === PROVIDER_THINKING_LEVEL_CHANGED
            || error.code === PROVIDER_THINKING_LEVEL_UNSUPPORTED
            || error.code === PROVIDER_CONTEXT_WINDOW_EXCEEDED
            // LG-A (L32): the routed call ends for the structure-repair call; its attempt's FAILED row is already written.
            || error.code === PROVIDER_STRUCTURE_UNREPAIRED
            || (PROVIDER_COST_ENVELOPE_REFUSAL_CODES as readonly string[]).includes(error.code));
        // Unwrapped, as our database gave it: a caller reads a wrapped one as the AI's failure and asks the backup AI.
        if (error instanceof AnswerRecordLost) throw error.cause;
        lastContentRejection = null;
        lastError = error;
        // The send itself failed, before any reply of it was refused and recorded.
        const failedBeforeReply = !ledgerRecorded;
        let rowOutcome: ProviderFollowUpFailure["outcome"] = "FAILED";
        if (!ledgerRecorded) {
          lastOutcome = error instanceof DOMException && error.name === "TimeoutError" ? "TIMED_OUT" : "FAILED";
          rowOutcome = error instanceof ProviderUnbilledRefusal ? "REFUSED" : lastOutcome;
          lastLedgerEntryRef = await this.#options.appendLedgerEntry({
          attemptId,
          runId: request.runId,
          actionKind: "MODEL_CALL",
          callSiteKey: request.callSiteKey,
          subjectItemId: request.subjectItemId,
          stanceAtAction: "UNASSIGNED",
          // Preview retry fix, option B (spec 2026-10-11 §1.2 (d)): a provably unbilled refusal is
          // recorded as REFUSED, which no attempt count includes, so it never uses up the step. The
          // thrown error keeps `lastOutcome` FAILED: hold and halt records accept only TIMED_OUT/FAILED
          // (`migrations/0021_dr174_cooldown_prune.sql:34-38`).
          outcome: rowOutcome,
          ...callFacts,
          thinkingLevel: attemptThinkingLevel,
          inputHash,
          contractHash: request.contractHash,
          actorRef: request.providerRef,
          rawArtifactRef,
          startedAt,
          finishedAt: new Date()
          });
          // A good answer whose own record failed is lost, whatever this row says of the attempt.
          if (!accepted && !unansweredUnrecorded && (!chargeReached || chargeWritten)) sendEnd = "RECORDED";
        }
        // The attempt is RECORDED before the refusal leaves: a relabelled answer
        // is a FAILED attempt in the ledger, with its artifact, and only then a
        // refusal the caller sees unwrapped. A frame refusal on the initial
        // packet never reaches here at all, and one on a repair packet has
        // already been ledgered by the rejection branch above.
        // Another model answered: the vendor's failure, once its FAILED row is written, so the seat's backup is asked; never retried.
        if (error instanceof ProviderOtherModelAnswered) throw new ProviderCallFailedError(error, attempt, "FAILED", error.ledgerEntryRef ?? lastLedgerEntryRef);
        if (shortCircuit) throw error;
        // NV-50: never send another paid attempt while this one's money is unrecorded (the unanswered write failed, or
        // recordCall's own store write did, whose commit outcome is unknown). Wrapped as PROVIDER_CALL_FAILED.
        if (unansweredUnrecorded || (chargeReached && !chargeWritten)) break;
        /**
         * The same AI's follow-up could not be sent or answered (a transport failure, a timeout, an unbilled refusal, the
         * vendor's refusal): never a dead end. A follow-up the gate proved unbilled is resent once, here, inside the call
         * (`followUpResend`, the preview policy's wait), so the call's first send is never paid twice. Then, when the call's
         * reply to the original question was broken in form, the copy call copies that reply, and the call ends for it with
         * the follow-up's failure named. A usage cap keeps its own path below (the seat caller switches on it at once), and so
         * does an oversized packet (our own refusal, the same every time): neither is the vendor failing the follow-up. (A
         * follow-up that would not fit is not sent at all when the call has a reply for the copy: the copy copies it.)
         */
        if (routed && followUpAttempt && failedBeforeReply && !packetRefused
          && !(error instanceof TypedDomainError && error.code === PROVIDER_USAGE_CAP)) {
          if (error instanceof ProviderUnbilledRefusal && !followUpResent && request.followUpResend !== undefined) {
            followUpResent = true;
            let report: ((outcome: unknown) => void) | null = null;
            try {
              report = await request.followUpResend(error);
            } catch {
              report = null; // a wait that cannot be made is no resend
            }
            if (report !== null) {
              resend.report = report;
              // The same follow-up again, at the same place in the call: its REFUSED row holds none.
              attempt -= 1;
              continue;
            }
          }
          if (structureFirst !== null) {
            throw new ProviderStructureUnrepairedError(structureFirst.rejected, attempt, structureFirst.rawArtifactRef,
              structureFirst.ledgerEntryRef, structureFirst.reply, repairAttempts,
              Object.freeze({ outcome: rowOutcome, ledgerEntryRef: lastLedgerEntryRef }));
          }
        }
        /**
         * Model scorecard R4 + pre-flight ruling F11: a usage cap is still there
         * one backoff later, so the loop stops on the attempt that met it — after
         * its FAILED row, like an oversized packet — and the caller gets today's
         * PROVIDER_CALL_FAILED with the cap as its `cause`. Wrapped, so a seat
         * with no runner-up (every legacy run) halts the member exactly as a
         * relay failure does today; the seat caller reads the cap off `cause`
         * and switches to the runner-up at once (A16a).
         */
        if (error instanceof TypedDomainError && error.code === PROVIDER_USAGE_CAP) break;
        /**
         * PR B: a vendor refusal and a reply this engine cannot use (a tool
         * call it never offered) were both billed, and asking again is most
         * likely a second bill for the same answer. Stopped like the usage
         * cap: after the FAILED row, wrapped as PROVIDER_CALL_FAILED with the
         * reason as its `cause`, so every caller handles it as it handles any
         * failed member today.
         */
        if (error instanceof TypedDomainError
          && (error.code === PROVIDER_CONTENT_REFUSED || error.code === PROVIDER_REPLY_UNSUPPORTED)) break;
        // All-steps format robustness (2026-10-12): a call whose later POSTs are for content repairs only ends here.
        if (request.retryOnlyAfterContentRejection === true) break;
        if (request.undeliveredOnce === true && error instanceof ProviderUnbilledRefusal) break;
      } finally {
        if (sent && !kept) request.sendWatch?.ended(sendEnd);
      }
      // L4-F2: an oversized packet is deterministic — resending it would burn the ceiling for
      // an identical refusal, so the loop stops on the attempt that refused it.
      if (packetRefused) break;
    }
    // The same AI's follow-up to a reply whose form was broken gave nothing usable: the copy call copies the best reply the call
    // has (`copyCandidate`), never a dead end. Only when the call ended on that refused reply (or on a send that could not go out
    // after it): a later send that ended the call on a stop of its own (its money unrecorded, a usage cap) ends it with that
    // stop, and no copy is sent. A later send that would not fit was never sent: the copy was asked for before it.
    if (copyCandidate !== null && lastContentRejection !== null) {
      throw new ProviderStructureUnrepairedError(copyCandidate.rejected, attemptsMade, copyCandidate.rawArtifactRef,
        copyCandidate.ledgerEntryRef, copyCandidate.reply, repairAttempts);
    }
    if (lastContentRejection !== null) {
      throw new ProviderContentUnacceptedError(
        lastContentRejection.attempts,
        lastContentRejection.parseStatus,
        lastContentRejection.parseError,
        lastContentRejection.rawArtifactRef,
        lastContentRejection.ledgerEntryRef,
        // R1d (PF-D6.5): only a call that ended cut off says how it ran out of room.
        lastContentRejection.parseStatus === PROVIDER_CONTENT_LENGTH_EXCEEDED
          ? Object.freeze({ cutOffs: lengthFailures, lastAtLowestLevel: lastCutOffAtLowestLevel })
          : null
      );
    }
    throw new ProviderCallFailedError(
      lastError,
      attemptsMade,
      lastOutcome,
      lastLedgerEntryRef
    );
  }
}

export class VllmOpenAICompatibleProviderGateway implements ProviderGateway {
  readonly #delegate: OpenAICompatibleProviderGateway;

  constructor(options: OpenAICompatibleGatewayOptions) {
    this.#delegate = new OpenAICompatibleProviderGateway(options);
  }

  call(request: ProviderCallRequest): Promise<ProviderCallResult> {
    return this.#delegate.call(request);
  }
}

/**
 * Multi-model preview, PR B: the native Anthropic Messages adapter. The wire is
 * ./anthropic-messages.ts; the attempt loop is the shared one above.
 */
export class AnthropicMessagesProviderGateway implements ProviderGateway {
  readonly #delegate: OpenAICompatibleProviderGateway;

  constructor(options: Omit<OpenAICompatibleGatewayOptions, "adapterKind">) {
    this.#delegate = new OpenAICompatibleProviderGateway({
      ...options,
      adapterKind: ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND
    });
  }

  call(request: ProviderCallRequest): Promise<ProviderCallResult> {
    return this.#delegate.call(request);
  }
}

// V-11 addendum layers 1-3: THE one frame every hand-off is built with, and the
// door that refuses a packet built any other way. See ./prompt-frame.ts.
export { CONTENT_RULE_ID, CONTENT_RULE_TEXT, CONTENT_RULE_HEADING, CONTENT_RULE_V1_HEADING, CONTENT_RULE_V1_ID, CONTENT_RULE_V1_TEXT, CONTENT_RULE_V2_HEADING, CONTENT_RULE_V2_ID, CONTENT_RULE_V2_RULE_4, CONTENT_RULE_V2_TEXT } from "./content-rule.js";

export {
  FRAMED_MATERIAL_FORMAT,
  FULL_RE_ASK_OWN_REPLY_BYTES_PER_TOKEN,
  PATCH_REPLY_FORM,
  PATCH_REPLY_FORM_SENTENCE,
  PER_CALL_MARKERS_HEADING,
  PROMPT_FRAME_VERSION,
  REVISION_REPLY_FORM,
  TEXT_QUOTE_RULE_SENTENCE,
  appendFramedRejection,
  assertFramedPrompt,
  buildFramedPatchPrompt,
  buildFramedPrompt,
  buildFramedReAskWithOwnReply,
  buildFramedRepairPrompt,
  buildFramedRevisionPrompt,
  fullReAskHandsBack,
  fullReAskOwnReplyMaxBytes,
  // R1d final wave A3: the patch path rule, so the practice reads a stored patch only under the gateway's own rule.
  isPatchPath,
  promptContractFingerprintText,
  promptTextHasReservedToken,
  answerFormNames,
  framedAnswerForm,
  readPromptFrame,
  schemaFailureLimits,
  schemaFailureLocator,
  splitCacheablePrefix,
  splitFramedMaterialField,
  sharedFenceRandomBytes,
  sharedFirstChatMessages,
  type FramedMaterialField,
  type FramedPatchLocator,
  type FramedPrompt,
  type FramedRepairLocator,
  type FramedRevisionLocator,
  type FramedSizeLimit,
  type PromptContract,
  type PromptFramePresence
} from "./prompt-frame.js";

// Patch follow-up (owner design, 2026-10-12): which refused replies get the short follow-up, and the merge.
export {
  mergePatchReply,
  planPatchFollowUp,
  schemaFailurePaths,
  type PatchFollowUpPlan
} from "./patch-follow-up.js";

// The refusal record: what a refused reply broke, in codes and the answer form's own names, kept in the clear.
export { refusalIssuesOfRefusal, refusalNamesOf } from "./refusal-record.js";

// V-11 addendum layer 5: tripwires — typed signals on the run, never gates.
export {
  PROMPT_TRIPWIRE_SIGNALS,
  scanPromptTripwires,
  type PromptTripwireSignal,
  type PromptTripwireSignalCode
} from "./prompt-tripwire.js";

// DR-181/DR-182's provider health probe (moved here by ruling J21 so the API and
// the runner share ONE implementation). See ./provider-probe.ts.
export {
  observeClaimTimeTarget,
  observePreviewProviderTarget,
  observeProviderTarget,
  previewProbeRoundBusy,
  probeTarget,
  PROVIDER_PROBE_GATE_UNAVAILABLE,
  PROVIDER_PROBE_NOT_ON_REGISTER,
  PROVIDER_PROBE_UNBILLED_REFUSAL,
  type ProviderProbeObservation,
  type ProviderProbeRecorder
} from "./provider-probe.js";

export { ProviderSentBilledFailure, ProviderUnbilledRefusal } from "./unbilled-refusal.js";

export {
  PROMPT_CHECK_REFUSALS, PROVIDER_PAGE_TEXT_UNPLACED, PROVIDER_SENT_FORM_INVALID, PROVIDER_SENT_INPUT_OVER_LIMIT, assertSentForm,
  packetWithExactPassageRefs, packetWithPageTexts, packetWithPassageRefs, packetWithPassageTexts, type PassageRecordedForm
} from "./sent-form.js";
// Story format robustness (2026-10-12): the tolerant decode of a model's JSON answer.
export {
  contentRepairsOf,
  decodedRepairsOf,
  decodeModelJson,
  END_GAME_REPLY_REPAIRS,
  MAP_REPLY_SALVAGE_REPAIRS,
  MODEL_JSON_STRUCTURE_REPAIRS,
  modelJsonFenceBody,
  modelJsonLateRepair,
  modelJsonObjectSpans,
  modelJsonSyntaxRepair,
  parsedWithRepairs,
  rememberingAcceptedReply,
  STRUCTURE_SALVAGE_REPAIRS,
  type ModelJsonDecoded,
  type ModelJsonDecodeOptions,
  type ModelJsonDecodeRepair,
  type ModelJsonStructureRepair,
  type ModelJsonSyntaxRepair,
  type MapReplySalvageRepair,
  type ModelJsonRepair,
  type ModelReplyFacts,
  type StructureSalvageRepair
} from "./model-json.js";
// Length guidance L27: the words of a reply (information only).
export { replyWordCount } from "./reply-words.js";
// LG-A (spec 2026-10-15, L33): the plain-word follow-up sentences.
export {
  CONTENT_FOLLOW_UP_REASON_MAX_SENTENCES, CONTENT_FOLLOW_UP_SENTENCES, contentFollowUpReason, contentFollowUpReasonOf, contentFollowUpSentence,
  contentFollowUpSentenceIsOwn, isContentFollowUpReason, isContentFollowUpSentence, refusalIssueCodes
} from "./content-follow-up.js";
// LG-A (spec 2026-10-15, L31-L34): the reply fixer and the failure classes.
export {
  REPLY_FAILURE_CLASSES, admitsOnlyTheEmptyList, fixReplyStructure, replyFailureClassOf,
  type ReplyFailureClass, type ReplyFixed, type ReplyFixerOptions, type ReplyFixerRepair
} from "./reply-fixer.js";
// LG-A (spec 2026-10-15, L32): the structure-repair call.
export {
  STRUCTURE_REPAIR_ANSWER_FORM, STRUCTURE_REPAIR_CALL_SITE_PREFIX, STRUCTURE_REPAIR_CONTRACT_HASH, STRUCTURE_REPAIR_CONTRACT_ID,
  STRUCTURE_REPAIR_INSTRUCTION, STRUCTURE_REPAIR_PASSED_STOPS, STRUCTURE_REPAIR_PROMPT_CONTRACT, structureRepairCallSiteKey, structureRepairKeepsWords,
  structureRepairOriginalKey, structureRepairTextsKeptAt, withStructureRepair, type StructureRepairRoute,
  type StructureRepairTextsKept,
  // Refused-repair salvage (2026-10-16, A1): the verified subset of a STRUCTURE reply, read in code with no call.
  salvageStructureReply, structureSalvageFor, type StructureSalvage, type StructureSalvageRefusal,
  // How the same AI is asked again about a reply whose form is broken, before the structure-repair call.
  structureFollowUpFor, structureFollowUpsFor,
  // A reclaim replays a call code rescued, or one its short follow-up answered, from its recorded rows, and a recorded copy
  // only when it still passes the live copy's check.
  structureCopyAccepts, structureReplayReaders
} from "./structure-repair.js";
export * from "./anthropic-token-count.js";
export * from "./preview-test.js";
// V4 start step, Task 2: the one final-writer rule for v2 runs.
export * from "./preview-final-writer.js";
// Perplexity plan 2026-10-30, task W2-1: the web search adapter (a search provider kind, never a model).
export * from "./perplexity-search.js";
// Side-by-side spec §13, addition D12-D20 (owner 2026-10-22): the preview line-up as a settings value, the env's gate part.
export * from "./preview-line-up.js";
// Side-by-side spec §13, addition D24 (owner 2026-10-22: providers only, not the models, listed automatically): the
// companies the declared targets reach, for the "AI providers" legal page.
export {
  assertReviewedProviderCompanies, providerCompaniesOfTargets
} from "./provider-companies.js";
// The companies text may be sent to: the ones the public Provider Register lists, confirmed.
export * from "./register-companies.js";
// Parallel calls §3.3 (owner ruling O4): one probe for a busy preview model.
export * from "./preview-busy.js";

// Multi-model preview, PR B: the native Anthropic Messages wire. The support chat
// speaks it too (Claude Haiku 5.5), so the host, the headers and the key-shape
// rule are exported from the one file that owns them.
export {
  ANTHROPIC_API_HOST,
  ANTHROPIC_DOSSIER_FIRST_SYSTEM,
  ANTHROPIC_API_VERSION,
  ANTHROPIC_EFFORT_LEVELS,
  ANTHROPIC_MESSAGES_BASE_URL,
  ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND,
  ANTHROPIC_COUNT_TOKENS_PATH,
  ANTHROPIC_MESSAGES_PATH,
  ANTHROPIC_PER_CALL_MARKERS_SEPARATOR,
  PROVIDER_CONTENT_REFUSED,
  PROVIDER_PACKET_UNSUPPORTED,
  PROVIDER_REPLY_UNSUPPORTED,
  anthropicCacheableMessages,
  anthropicCacheableSystem,
  anthropicCountTokensRequestBody,
  anthropicMessagesRequestBody,
  anthropicMessagesRequestHeaders,
  anthropicUsageAsEngineUsage,
  assertAnthropicCredentialShape,
  readAnthropicMessagesReply,
  type AnthropicMessagesReply,
  type AnthropicSystemBlocks,
  type AnthropicTextBlock
} from "./anthropic-messages.js";
export * from "./preview-models.js";
export * from "./prompt-cache.js";
export * from "./preview-remaining.js";
export * from "./kept-answer-mark.js";
export * from "./send-again-mark.js";
// The gate's /state and /reopen, for the Owner's Gates tab on the Team page.
export * from "./preview-gate-state.js";
// The numbers of a gate's count, shared by every road that reads it before a call.
export * from "./gate-count.js";
export * from "./person-gates.js";
// Spec 2026-10-12 §4.2–§4.4: the owner's thinking-level table, the step names and the level lookup.
export * from "./preview-thinking.js";
