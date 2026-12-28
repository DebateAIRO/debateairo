import { TypedDomainError } from "@debateai/kernel";
import {
  PersonGateHeld, anthropicMessagesRequestBody, anthropicMessagesRequestHeaders, assertFramedPrompt, PREVIEW_ANTHROPIC_MESSAGES_URL, PREVIEW_GATE_SLOT_WAIT_MS,
  PREVIEW_PROVIDER_NAMES, PREVIEW_REQUEST_BODY_MAX_BYTES, PreviewGateUnsent, PreviewModelCooling, PreviewModelNotServed, previewModelRow,
  openAiRequiredMembers, previewChargedInputTokens, previewModelSeatable, previewProviderOutputTokensMember, previewProviderSocket, previewSamplingMembers, PreviewUnbilledRefusal,
  PreviewVendorRefusedUnbilled, PROVIDER_CONTENT_REFUSED, PROVIDER_GATE_UNAVAILABLE, PROVIDER_REPLY_UNSUPPORTED, ProviderSentBilledFailure, ProviderUnbilledRefusal,
  readAnthropicMessagesReply, scanPromptTripwires, type PreviewEffort, type PreviewGateSettings, type PreviewProviderName,
  type PromptFramePresence, type PromptPacket
} from "@debateai/providers";
import { letGoOnAbort, type FastCheckUsage } from "../question-language/transport.js";
import { isJudgeIdentifier, PublicationJudgeFailure, type JudgeFailureCause, type PublicationJudgePort } from "./check.js";

/**
 * THE CONTENT CHECKS ON A SITE WITH THE PREVIEW GATE. The publication judge (a finished Free debate, an owner's Publish, the
 * Report button, contributions and AI-written reports on public pages) and the end-of-debate synthesis check go to Claude
 * Haiku 5.5 through the Anthropic gate, as the question check does. There the API holds no vendor key and its egress proxy
 * lets only the payment hosts through, so the support target (SUPPORT_MODEL_TARGET_JSON) could never reach the vendor: the
 * gate holds the key, and reserves, settles and caps every call in its own daily pot.
 *
 * The route, decided once at boot from the env's preview gate part:
 *   preview, the guarded fetch and the Anthropic gate's socket   GATE            the gate; no key, the support target never read
 *   preview without either                                       OFF             no judge: every check is unavailable
 *   no preview                                                   SUPPORT_TARGET  the support target when it is set
 * A preview never takes the support target: that would put a vendor key in the API, and its calls could not leave anyway.
 */
export type ContentCheckRoute = Readonly<{ kind: "GATE"; fetch: typeof fetch }> | Readonly<{ kind: "OFF" }> | Readonly<{ kind: "SUPPORT_TARGET" }>;

export function contentCheckRouteFor(preview: Readonly<{ fetch: typeof fetch | undefined; anthropicSocket: string | undefined }> | null): ContentCheckRoute {
  if (preview === null) return Object.freeze({ kind: "SUPPORT_TARGET" });
  return preview.fetch !== undefined && preview.anthropicSocket !== undefined
    ? Object.freeze({ kind: "GATE", fetch: preview.fetch })
    : Object.freeze({ kind: "OFF" });
}

/**
 * How long a check that runs in the background may take: the Free sweep, the contributions and AI-written reports on public
 * pages, and the end-of-debate synthesis check's worker. On the gate it also waits out the gate's slot queue
 * (PREVIEW_GATE_SLOT_WAIT_MS) on top of D: running debates can hold the gate's few slots, and nobody waits on these checks.
 * An owner's Publish keeps D, because the website's publish wait is sized for D (packages/register/src/publication-check-policy.ts),
 * and the Report button keeps its own limit: a check still queued then is simply unavailable, which nothing publishes or hides.
 */
export function contentCheckBackgroundDeadlineMs(route: ContentCheckRoute, deadlineMs: number): number {
  return route.kind === "GATE" ? deadlineMs + PREVIEW_GATE_SLOT_WAIT_MS : deadlineMs;
}

/** On the gate: one call at a time for a check nobody waits on, and two for an owner's Publish (see below). */
const CONTENT_CHECK_GATE_BACKGROUND_CALLS_AT_ONCE = 1;
const CONTENT_CHECK_GATE_PUBLISH_CALLS_AT_ONCE = 2;

/**
 * How many of one check's calls may be at the gate at the same time, as the check's `maxConcurrentCalls`. The gate runs
 * few calls at once (its GO's max_concurrent_calls, 2 in deploy/preview-gate/v3/README-anthropic.md), and those slots
 * also serve the runner's Claude Haiku calls and the question check. A call that finds them full waits in the gate's
 * queue, in turn, and is refused after the gate's slot wait. With the check's own bound (publication-check/check.ts) a
 * long debate's check would put a string of calls in that queue at once, ahead of a debate's call or a person's
 * question, which could then be refused. So on the gate a check that runs in the background (the sweeps, and the
 * end-of-debate check's worker, which then checks one finished debate at a time: synthesis-check/worker.ts) sends one call
 * at a time and never holds more than one slot; it has the slot wait on top of D for its calls one after another. An
 * owner's Publish, which a person waits for within D, sends two: as many as the GO runs at once, so its calls never
 * queue behind each other, and at most one of them is ahead of anyone else's. Other routes keep the check's own bound.
 */
export function contentCheckCallsAtOnce(route: ContentCheckRoute, who: "BACKGROUND" | "PUBLISH"): Readonly<{ maxConcurrentCalls?: number }> {
  if (route.kind !== "GATE") return Object.freeze({});
  return Object.freeze({ maxConcurrentCalls: who === "PUBLISH" ? CONTENT_CHECK_GATE_PUBLISH_CALLS_AT_ONCE : CONTENT_CHECK_GATE_BACKGROUND_CALLS_AT_ONCE });
}

/** The provider and model the checks' records name on the gate route (the question check's preview port names the same). */
export const CONTENT_CHECK_GATE_PROVIDER_REF = "anthropic";
export const CONTENT_CHECK_GATE_MODEL = "claude-haiku-5-5";
/** The lowest level on the gate's reviewed menu, as the question check asks: a check fills in a short answer form. */
const CONTENT_CHECK_GATE_EFFORT = "low";
/** The answer bound the hosted support adapter and the question check send; the gate reserves its whole bound either way. */
const CONTENT_CHECK_GATE_MAX_OUTPUT_TOKENS = 16_000;
/** The largest reply read, as the support adapter reads. */
const CONTENT_CHECK_GATE_REPLY_MAX_BYTES = 256 * 1024;

export type ContentCheckGateFailureKind =
  /** The packet is not a framed prompt: nothing left the process. */
  | "DOOR_REFUSED"
  /** The body could not be built, or would be larger than a standard call: nothing was sent. */
  | "NOT_SENT"
  /** The caller's time ran out. */
  | "DEADLINE"
  /** A refusal the app can tell reserved nothing: the guard's own, or the gate's busy, cooling, not served, the day used up. */
  | "REFUSED"
  /**
   * Anything else on the way, which may have been charged: the gate booked the call without an answer, its answer did not
   * come back, or it refused in a way the app cannot tell from a failure after a reservation (its opaque stop, a halted gate).
   */
  | "SEND_FAILED"
  /** The vendor's own status, passed on by the gate. */
  | "HTTP_STATUS"
  /** The answer was cut off at its bound. */
  | "TRUNCATED"
  /** A reply that is not one usable text answer. */
  | "UNUSABLE";

export class ContentCheckGateFailure extends Error {
  /**
   * `billed`: the gate may have charged this call; false only for a failure that provably reserved nothing.
   * `refused`: the same call sent again would meet the same refusal at once (see refusedAgain below), so the checks do not
   * send it a second time.
   * `noBackup`: no other AI is asked after this failure: a money stop at the gate (moneyStop below), a vendor that declined to
   * answer the packet (replyDeclined below), or a vendor status that refuses the request itself (vendorRefusedRequest below).
   * `slotsFull`: the gate's slots stayed full for its whole slot wait (gateSlotsFull below): a check with a backup asks the
   * backup at once instead of sending the same call to this gate a second time.
   */
  constructor(readonly kind: ContentCheckGateFailureKind, readonly billed: boolean, readonly refused = false, readonly noBackup = false,
    readonly slotsFull = false) {
    super(kind);
    this.name = "ContentCheckGateFailure";
  }

  /** The AI replied, and the gate settled the call, but the reply is no answer: it declined, was cut off or was not usable text. */
  get answered(): boolean {
    return this.kind === "UNUSABLE" || this.kind === "TRUNCATED";
  }
}

/**
 * A refusal the app can tell reserved nothing: the guarded fetch's own refusal (a TypeError), the gate's busy, cooling,
 * not-served and never-reached answers (ProviderUnbilledRefusal), a day whose pot or call count is used up, and a call this
 * server's guard kept from the gate (PersonGateHeld). Not here,
 * so counted as possibly charged: the gate's opaque PREVIEW_TEST_AUTHORITY_STOPPED, which covers every failure after a
 * reservation as well as refusals before one (a caller its GO does not list, a request it finds invalid); a halted gate,
 * which the guarded fetch reads the same way whether the gate said AUTHORITY_HALTED before reserving or stopped a call it
 * had sent and then halted; and a line the gate closed without an answer.
 */
function reservedNothing(error: unknown): boolean {
  return error instanceof TypeError || error instanceof ProviderUnbilledRefusal || error instanceof PersonGateHeld
    || (error instanceof TypedDomainError && error.code === "DAILY_COST_ENVELOPE_REACHED");
}

/**
 * Whether the guarded fetch's error is a refusal that the same call meets again at once, so a check never sends that call a
 * second time: the guard's own refusal of the request (a TypeError), the day's pot or call count used up, the gate's stop
 * (which may be money), a halted gate, and a model the gate does not serve or lets cool off for a while. A busy gate, a
 * vendor the gate could not reach or that failed, and a line closed without an answer are not refusals of the call itself:
 * a second send may be answered.
 */
export function refusedAgain(error: unknown): boolean {
  if (error instanceof TypeError || error instanceof PreviewModelNotServed || error instanceof PreviewModelCooling) return true;
  return error instanceof TypedDomainError && (error.code === "DAILY_COST_ENVELOPE_REACHED"
    || error.code === "RUN_COST_ENVELOPE_MONEY_REACHED" || error.code === PROVIDER_GATE_UNAVAILABLE);
}

/**
 * Whether the guarded fetch's error is a money stop at the gate: its day's pot or call count used up, or its stop, which may be
 * money. A money stop is never a reason to ask another AI: the check ends there, as it did before it had backups.
 */
export function moneyStop(error: unknown): boolean {
  return error instanceof TypedDomainError && (error.code === "DAILY_COST_ENVELOPE_REACHED" || error.code === "RUN_COST_ENVELOPE_MONEY_REACHED");
}

/**
 * A reply in which the vendor declined to answer the packet. No other AI is asked after it: a text one AI would not read stays
 * without a verdict, so a backup is never the way a text gets past a check.
 */
export function replyDeclined(error: unknown): boolean {
  return error instanceof TypedDomainError && error.code === PROVIDER_CONTENT_REFUSED;
}

/**
 * Whether the guarded fetch's error is the gate's "slots full" refusal: the gate's calls in flight stayed at its GO's limit for
 * the whole of its slot wait, so it refused the call without reserving or sending it (preview_budget_authority.py raises
 * CONCURRENCY_LIMIT_REACHED once SLOT_WAIT_SECONDS pass without a slot, for a standard call and for a final writer's own slot
 * alike). The guarded fetch hands that refusal on as the plain PreviewUnbilledRefusal (preview-test.ts previewAuthorityRefusal),
 * the only refusal it makes of that class itself; the class's other kinds say something else and are not this: the vendor busy
 * (PreviewVendorRefusedUnbilled), a model cooling off or not served (its subclasses), and a vendor that erred unbilled or was not
 * reached (PreviewGateUnsent). The same AI sent again would most likely wait the slot wait out again, so a check with a backup
 * asks the backup at once.
 */
export function gateSlotsFull(error: unknown): boolean {
  return error instanceof PreviewUnbilledRefusal && !(error instanceof PreviewVendorRefusedUnbilled) && !(error instanceof PreviewGateUnsent);
}

/**
 * The guarded fetch, watched for a refusal the same call meets again (refusedAgain), a money stop (moneyStop) and full slots
 * (gateSlotsFull), for a sender that folds whatever the fetch threw into one code of its own (the question check's, through
 * question-language/transport.ts): the caller can still tell such a refusal from a line that failed. One per call.
 */
export function watchForRefusal(guarded: typeof fetch): Readonly<{ fetch: typeof fetch; refused(): boolean; moneyStop(): boolean; slotsFull(): boolean }> {
  let refused = false;
  let money = false;
  let full = false;
  return Object.freeze({
    fetch: (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      try { return await guarded(input, init); } catch (error) {
        refused = refusedAgain(error);
        money = moneyStop(error);
        full = gateSlotsFull(error);
        throw error;
      }
    }) as typeof fetch,
    refused: () => refused,
    moneyStop: () => money,
    slotsFull: () => full
  });
}

/**
 * Whether an error status says the vendor could not serve the call just then (it timed out, had too many requests, failed
 * or was overloaded), so the same call sent again may be answered. Every other status refuses the request itself (a bad
 * request, no access, not found, too large): the same call is refused again, so it is not sent a second time.
 */
export function statusMayPassAgain(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

/**
 * Whether a vendor's error status, where the app can see it, refuses the request itself: a 4xx other than 408 (timed out) and
 * 429 (too many requests). Like a reply the vendor declined, it ends the asking: no second send and no other AI, so a backup is
 * never the way a text one vendor refused gets past a check.
 *
 * Where the app sees the status: the support target's own route (no gates), and a reply a gate passes on with the vendor's
 * status. Today's gates pass on only a settled 200 (preview_budget_authority.py assess_reply); a vendor's error status reaches
 * the app as one of the gate's own words, which do not carry it: Anthropic's well-formed 400, 404, 413 and 500 alike as
 * PROVIDER_ERROR_UNBILLED (PreviewGateUnsent, also the word for a vendor that was not reached), another 4xx that names no bill
 * as PROVIDER_CHARGE_BOOKED_MAX (also the word for a call that failed after it was sent), and 401, 402, 403 and 407 as a halted
 * gate or its opaque stop. Those stay as the gate words them.
 */
export function vendorRefusedRequest(status: number): boolean {
  return status >= 400 && status <= 499 && status !== 408 && status !== 429;
}

/**
 * A reply the provider layer reads as billed and never retried: the vendor declined to answer, or the reply carried something
 * this app never asked for (packages/providers/src/anthropic-messages.ts). The same call would end the same way.
 */
export function replyRefusedAgain(error: unknown): boolean {
  return error instanceof TypedDomainError && (error.code === PROVIDER_CONTENT_REFUSED || error.code === PROVIDER_REPLY_UNSUPPORTED);
}

export type ContentCheckGateAnswer = Readonly<{ text: string; usage?: Readonly<{ input_tokens: number; output_tokens: number }> }>;
export type ContentCheckGateCall = (input: Readonly<{ packet: PromptPacket; signal: AbortSignal;
  /**
   * Heard once for a call the gate was paid for, whatever its answer was good for, and also when it ends after the time limit; never for a
   * call refused before it was sent. Heard by the calls of the chat-completions wire (createChatCompletionsCheckGateCall).
   */
  paid?: (usage: FastCheckUsage) => Promise<void> }>) => Promise<ContentCheckGateAnswer>;

const counted = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/**
 * One check call through the Anthropic gate: Claude Haiku 5.5, the gate's lowest level, no key header, the exact Messages URL
 * the guarded fetch routes to that gate.
 *
 * `fetch` is the guarded fetch over gate ports that half-close on an abort (main.ts: contentCheckFetch). The caller's
 * signal goes to it, so a call still waiting in the gate's queue when the check's time runs out is cancelled before the gate
 * sends it (nothing paid), and a call the gate already sent is delivered and dropped, never cut off: a gate whose paid reply
 * cannot be delivered halts. The time limit is raced here too, so the check ends on time whatever the port does.
 *
 * The door is the support adapter's: a packet that is not a framed prompt never leaves the process, and an answer is scanned
 * for the frame's tripwires, which are reported by code only. A body larger than a standard call is refused here, so a check
 * never takes a final writer's slot or cap. Nothing is recorded as spend: the gate settles these calls. The vendor's token
 * counts are returned for the checks' own measures.
 */
export function createContentCheckGateCall(options: Readonly<{ fetch: typeof fetch; reportDiagnostic?: (code: string) => void }>): ContentCheckGateCall {
  const report = (code: string): void => {
    try { options.reportDiagnostic?.(code); } catch { /* A failing log sink never fails a check. */ }
  };
  return async ({ packet, signal }) => {
    let frame: PromptFramePresence;
    try { frame = assertFramedPrompt(packet); } catch { throw new ContentCheckGateFailure("DOOR_REFUSED", false, true); }
    let body: string;
    try {
      body = anthropicMessagesRequestBody({ model: CONTENT_CHECK_GATE_MODEL, maxTokens: CONTENT_CHECK_GATE_MAX_OUTPUT_TOKENS,
        thinkingLevel: CONTENT_CHECK_GATE_EFFORT, messages: packet.messages });
    } catch {
      throw new ContentCheckGateFailure("NOT_SENT", false, true);
    }
    if (Buffer.byteLength(body, "utf8") > PREVIEW_REQUEST_BODY_MAX_BYTES) throw new ContentCheckGateFailure("NOT_SENT", false, true);
    if (signal.aborted) throw new ContentCheckGateFailure("DEADLINE", false);
    let response: Response;
    try {
      response = await letGoOnAbort(options.fetch(PREVIEW_ANTHROPIC_MESSAGES_URL, {
        method: "POST", headers: anthropicMessagesRequestHeaders(undefined), body, signal }), signal);
    } catch (error) {
      if (signal.aborted) throw new ContentCheckGateFailure("DEADLINE", true);
      const unbilled = reservedNothing(error);
      throw new ContentCheckGateFailure(unbilled ? "REFUSED" : "SEND_FAILED", !unbilled, refusedAgain(error), moneyStop(error), gateSlotsFull(error));
    }
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined);
      throw new ContentCheckGateFailure("HTTP_STATUS", true, !statusMayPassAgain(response.status), vendorRefusedRequest(response.status));
    }
    let decoded: unknown;
    try {
      const raw = await response.text();
      if (Buffer.byteLength(raw, "utf8") > CONTENT_CHECK_GATE_REPLY_MAX_BYTES) throw new RangeError("CONTENT_CHECK_GATE_REPLY_TOO_LARGE");
      decoded = JSON.parse(raw);
    } catch {
      throw new ContentCheckGateFailure("UNUSABLE", true);
    }
    const reply = readAnthropicMessagesReply(decoded);
    if (reply.failure !== null) throw new ContentCheckGateFailure("UNUSABLE", true, replyRefusedAgain(reply.failure), replyDeclined(reply.failure));
    const normalized = reply.normalized as Readonly<{
      choices?: readonly Readonly<{ message?: Readonly<{ content?: unknown }>; finish_reason?: unknown }>[];
      usage?: Readonly<{ prompt_tokens?: unknown; completion_tokens?: unknown }>;
    }> | null;
    const choice = normalized?.choices?.[0];
    if (choice?.finish_reason === "length") throw new ContentCheckGateFailure("TRUNCATED", true);
    const content = choice?.message?.content;
    if (typeof content !== "string" || content.trim() === "") throw new ContentCheckGateFailure("UNUSABLE", true);
    const text = content.trim();
    for (const tripwire of scanPromptTripwires({ frame, contractId: frame.contractId, answer: text })) report(`PROMPT_TRIPWIRE:${tripwire.signal}`);
    const input = normalized?.usage?.prompt_tokens;
    const output = normalized?.usage?.completion_tokens;
    return counted(input) && counted(output) ? { text, usage: { input_tokens: input, output_tokens: output } } : { text };
  };
}

/**
 * ONE BACKUP AI OF A CHECK. When a check's first AI (Claude Haiku 5.5 through the Anthropic gate) gave no readable verdict after
 * its two sends, the check asks its backups in turn, each once, each through its own gate. A backup is one of the reviewed rows
 * a gate already serves for debates (preview-models.ts), so no company that does not already receive a person's text receives
 * it. `effort` is the thinking level the request names, a word on that row's own menu ("default": the request names none).
 */
export type CheckBackupAi = Readonly<{ provider: Exclude<PreviewProviderName, "anthropic">; model: string; effort: PreviewEffort }>;

/** The most backups a check asks after its first AI. */
const CHECK_BACKUPS_AT_MOST = 2;

const invalidBackup = (): TypedDomainError => new TypedDomainError("CHECK_BACKUP_AI_INVALID", "CHECK_BACKUP_AI_INVALID");

/**
 * A check's backups that this site can reach, in the check's own order. Every entry must be a reviewed row of its own gate that
 * a new settings version may seat (not partner-served, not marked "not served to us", not replaced), on the chat-completions
 * wire, with its thinking level on the row's menu, by a maker that neither the first AI nor an earlier backup has, with
 * identifiers the check's records accept; at most two. An order that breaks this is a mistake in the code and refuses the boot
 * by name (CHECK_BACKUP_AI_INVALID), so a model the gates stop serving cannot quietly stay in a check's order. An entry whose
 * gate this site's API has no socket for is left out: nothing could reach it.
 */
export function reachableCheckBackups(firstModel: string, order: readonly CheckBackupAi[],
  gates: readonly PreviewProviderName[]): readonly CheckBackupAi[] {
  const first = previewModelRow(firstModel);
  if (first === undefined || order.length > CHECK_BACKUPS_AT_MOST) throw invalidBackup();
  const makers = new Set([first.maker]);
  for (const ai of order) {
    const row = previewModelRow(ai.model);
    if (row === undefined || row.provider !== ai.provider || row.adapterKind !== "openai-compatible-http" || !previewModelSeatable(ai.model)
      || !(row.efforts as readonly string[]).includes(ai.effort) || makers.has(row.maker)
      || !isJudgeIdentifier(ai.provider) || !isJudgeIdentifier(ai.model)) throw invalidBackup();
    makers.add(row.maker);
  }
  return Object.freeze(order.filter(ai => gates.includes(ai.provider)));
}

/** The gates other than the Anthropic one that this site's API has a socket for: the only gates a check's backups can reach. */
export function checkBackupGatesOf(gate: PreviewGateSettings | undefined): readonly PreviewProviderName[] {
  if (gate === undefined) return Object.freeze([]);
  return Object.freeze(PREVIEW_PROVIDER_NAMES.filter(provider => provider !== "anthropic" && previewProviderSocket(gate, provider) !== undefined));
}

/**
 * THE BACKUP AIS CHOSEN FOR THE THREE CHECKS, in the order they would be asked. Chosen from the models the gates already serve in
 * debates and the current line-ups seat, cheap and quick, each of another maker and through another gate than the AI before it,
 * so one company's or one gate's trouble never takes two of the three out:
 *   1. DeepSeek-V4.1-Flash-1017 through the DeepInfra gate: the build every new line-up seats, a quick row, at "low", the level
 *      the first AI is asked at.
 *   2. GPT-6 Luna through the OpenAI gate: OpenAI's model at OpenAI itself, at "low" too. Where this site has no socket for that
 *      gate, the check asks the first backup only (reachableCheckBackups leaves Luna out).
 * The checks' instructions were written and tried on the first AI; how well these two judge has not been measured (the operator's
 * trial of the checks, tools/check-trial, asks the first AI only). Each check's own list below names this order.
 */
export const CHECK_BACKUP_AIS_CHOSEN: readonly CheckBackupAi[] = Object.freeze([
  Object.freeze({ provider: "deepinfra", model: "deepseek-ai/DeepSeek-V4.1-Flash-1017", effort: "low" }),
  Object.freeze({ provider: "openai", model: "gpt-6-luna", effort: "low" })
]);

/**
 * THE PUBLICATION CHECK'S BACKUP AIS, in the order they are asked (reachableCheckBackups says what an entry must be): the chosen
 * order above. To pick other models, put any order of reviewed rows a line-up may seat here, with a level on each row's menu; to
 * ask the first AI only, leave it empty.
 * Any AI provider on the Provider Register may be given a check, so a provider added here is listed there first.
 */
export const PUBLICATION_CHECK_BACKUP_AIS: readonly CheckBackupAi[] = CHECK_BACKUP_AIS_CHOSEN;

const recordOf = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as Readonly<Record<string, unknown>> : undefined;

/**
 * One check call to a backup AI through its own gate, on the chat-completions wire the DeepInfra, NanoGPT and OpenAI gates share:
 * the row's model id, the answer bound under the member that gate reads (previewProviderOutputTokensMember), the backup's thinking
 * level, the row's reviewed sampling (none for today's backups), the packet's messages as they are, and for OpenAI's own row the two
 * members its every request carries (openAiRequiredMembers). The instruction and the
 * material are the very bytes the first AI was sent, with the same boundary marker and so the same value the answer must carry;
 * only the envelope differs (the Anthropic wire carries the instruction in `system`, this wire as the first message). No key
 * header, and the exact chat-completions URL the guarded fetch routes to that gate.
 *
 * Everything else is the first AI's call (createContentCheckGateCall): the door, a standard call's size, the time limit raced
 * here, the reply bound, the tripwire scan, the failure kinds and what each says about a charge. A reply the vendor's filter
 * stopped, or one that carries a refusal instead of an answer, is the vendor declining. `handSignalToFetch: false` is for a fetch
 * whose gate ports tear the line down on an abort (the question check's): the time limit is then only raced here, and a call
 * the gate already took is delivered and dropped, never cut off, as the question check's first AI is; `paid` hears what it cost.
 */
export function createChatCompletionsCheckGateCall(options: Readonly<{
  fetch: typeof fetch; ai: CheckBackupAi; reportDiagnostic?: (code: string) => void; handSignalToFetch?: boolean;
}>): ContentCheckGateCall {
  const row = previewModelRow(options.ai.model);
  if (row === undefined || row.provider !== options.ai.provider || row.adapterKind !== "openai-compatible-http") throw invalidBackup();
  const url = `${row.baseUrl}/chat/completions`;
  const limitMember = previewProviderOutputTokensMember(row.provider);
  const report = (code: string): void => {
    try { options.reportDiagnostic?.(code); } catch { /* A failing log sink never fails a check. */ }
  };
  return async ({ packet, signal, paid }) => {
    let frame: PromptFramePresence;
    try { frame = assertFramedPrompt(packet); } catch { throw new ContentCheckGateFailure("DOOR_REFUSED", false, true); }
    let body: string;
    try {
      body = JSON.stringify({ model: row.model, [limitMember]: CONTENT_CHECK_GATE_MAX_OUTPUT_TOKENS,
        ...(options.ai.effort === "default" ? {} : { reasoning_effort: options.ai.effort }),
        ...previewSamplingMembers(row.baseUrl, row.model),
        messages: packet.messages.map(({ role, content }) => ({ role, content })),
        ...openAiRequiredMembers(row.baseUrl, row.model) });
    } catch {
      throw new ContentCheckGateFailure("NOT_SENT", false, true);
    }
    if (Buffer.byteLength(body, "utf8") > PREVIEW_REQUEST_BODY_MAX_BYTES) throw new ContentCheckGateFailure("NOT_SENT", false, true);
    if (signal.aborted) throw new ContentCheckGateFailure("DEADLINE", false);
    /** Tells what the reply cost, by its counts, or the most the call can come to when it names none (`decoded` null: it was not read). */
    const tellPaid = async (decoded: unknown): Promise<void> => {
      const usage = recordOf(recordOf(decoded)?.usage);
      const input = usage?.prompt_tokens;
      const output = usage?.completion_tokens;
      await paid?.(counted(input) && counted(output) ? { inputTokens: input, outputTokens: output, projected: false }
        : { inputTokens: Number(previewChargedInputTokens(Buffer.byteLength(body, "utf8"))), outputTokens: CONTENT_CHECK_GATE_MAX_OUTPUT_TOKENS, projected: true });
    };
    const paidLate = (call: Promise<Response>): void => {
      void call.then(async (late) => {
        if (late.status === 200) await tellPaid(await late.json().catch(() => null));
      }, async (error: unknown) => { if (error instanceof ProviderSentBilledFailure) await tellPaid(null); });
    };
    let response: Response;
    try {
      response = await letGoOnAbort(options.fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body,
        ...(options.handSignalToFetch === false ? {} : { signal }) }), signal, paidLate);
    } catch (error) {
      if (error instanceof ProviderSentBilledFailure) await tellPaid(null);
      if (signal.aborted) throw new ContentCheckGateFailure("DEADLINE", true);
      const unbilled = reservedNothing(error);
      throw new ContentCheckGateFailure(unbilled ? "REFUSED" : "SEND_FAILED", !unbilled, refusedAgain(error), moneyStop(error), gateSlotsFull(error));
    }
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined);
      throw new ContentCheckGateFailure("HTTP_STATUS", true, !statusMayPassAgain(response.status), vendorRefusedRequest(response.status));
    }
    let decoded: unknown;
    try {
      const raw = await response.text();
      if (Buffer.byteLength(raw, "utf8") > CONTENT_CHECK_GATE_REPLY_MAX_BYTES) throw new RangeError("CONTENT_CHECK_GATE_REPLY_TOO_LARGE");
      decoded = JSON.parse(raw);
    } catch {
      await tellPaid(null);
      throw new ContentCheckGateFailure("UNUSABLE", true);
    }
    await tellPaid(decoded);
    const reply = recordOf(decoded);
    const choice = Array.isArray(reply?.choices) ? recordOf(reply.choices[0]) : undefined;
    const message = recordOf(choice?.message);
    if (choice === undefined || message === undefined) throw new ContentCheckGateFailure("UNUSABLE", true);
    if (choice.finish_reason === "content_filter" || (typeof message.refusal === "string" && message.refusal.trim() !== "")) {
      throw new ContentCheckGateFailure("UNUSABLE", true, true, true);
    }
    if (choice.finish_reason === "length") throw new ContentCheckGateFailure("TRUNCATED", true);
    const content = message.content;
    if (typeof content !== "string" || content.trim() === "") throw new ContentCheckGateFailure("UNUSABLE", true);
    const text = content.trim();
    for (const tripwire of scanPromptTripwires({ frame, contractId: frame.contractId, answer: text })) report(`PROMPT_TRIPWIRE:${tripwire.signal}`);
    const usage = recordOf(reply?.usage);
    const input = usage?.prompt_tokens;
    const output = usage?.completion_tokens;
    return counted(input) && counted(output) ? { text, usage: { input_tokens: input, output_tokens: output } } : { text };
  };
}

/** The judge's diagnostics carry the judge's name, as on the support target's route. */
const JUDGE_DIAGNOSTIC_PREFIX = "PUBLICATION_JUDGE:";

/**
 * The publication judge on the gate route: the first AI, or with `ai` one of its backups (PUBLICATION_CHECK_BACKUP_AIS), whose
 * record names the backup's gate and model. Every failure is a PublicationJudgeFailure, which the checks read as UNAVAILABLE:
 * nothing is published, nothing is hidden, a report goes to a person and the sweep tries again later.
 */
export function createPreviewPublicationJudgeTransport(options: Readonly<{
  fetch: typeof fetch;
  ai?: CheckBackupAi;
  reportDiagnostic?: (diagnostic: Readonly<{ code: string }>) => void;
}>): PublicationJudgePort {
  const reportDiagnostic = (code: string): void => options.reportDiagnostic?.({ code: `${JUDGE_DIAGNOSTIC_PREFIX}${code}` });
  const send = options.ai === undefined ? createContentCheckGateCall({ fetch: options.fetch, reportDiagnostic })
    : createChatCompletionsCheckGateCall({ fetch: options.fetch, ai: options.ai, reportDiagnostic });
  return {
    providerRef: options.ai?.provider ?? CONTENT_CHECK_GATE_PROVIDER_REF,
    modelId: options.ai?.model ?? CONTENT_CHECK_GATE_MODEL,
    async complete(input) {
      try {
        return await send(input);
      } catch (error) {
        const kind = error instanceof ContentCheckGateFailure ? error.kind : "SEND_FAILED";
        const cause: JudgeFailureCause = kind === "DOOR_REFUSED" ? "JUDGE_DOOR_REFUSED"
          : input.signal.aborted ? "JUDGE_DEADLINE"
          : kind === "TRUNCATED" ? "JUDGE_ANSWER_NOT_JSON"
          : kind === "HTTP_STATUS" ? "JUDGE_HTTP_STATUS"
          : "JUDGE_TRANSPORT_FAILED";
        const failure = error instanceof ContentCheckGateFailure ? error : null;
        throw new PublicationJudgeFailure(cause, failure?.refused === true, failure?.noBackup === true, failure?.slotsFull === true,
          false, failure?.answered === true);
      }
    }
  };
}

/**
 * The publication check's backups this site can reach, each a judge over the same guarded fetch. `order` is the check's own
 * (PUBLICATION_CHECK_BACKUP_AIS) unless one is named; the site names none.
 */
export function previewPublicationBackupJudges(options: Readonly<{
  fetch: typeof fetch;
  gates: readonly PreviewProviderName[];
  order?: readonly CheckBackupAi[];
  reportDiagnostic?: (diagnostic: Readonly<{ code: string }>) => void;
}>): readonly PublicationJudgePort[] {
  return Object.freeze(reachableCheckBackups(CONTENT_CHECK_GATE_MODEL, options.order ?? PUBLICATION_CHECK_BACKUP_AIS, options.gates)
    .map(ai => createPreviewPublicationJudgeTransport({ fetch: options.fetch, ai,
      ...(options.reportDiagnostic === undefined ? {} : { reportDiagnostic: options.reportDiagnostic }) })));
}
