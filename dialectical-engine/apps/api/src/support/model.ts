import { THINKING_LEVEL_DEFAULT_ONLY, TypedDomainError } from "@debateai/kernel";
import type { SupportLanguage } from "@debateai/support-kb/catalog";
import {
  ANTHROPIC_API_HOST,
  ANTHROPIC_MESSAGES_BASE_URL,
  ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND,
  ANTHROPIC_MESSAGES_PATH,
  anthropicMessagesRequestBody,
  anthropicMessagesRequestHeaders,
  assertAnthropicCredentialShape,
  assertDeploymentProviderTargets,
  assertFramedPrompt,
  parseProviderDiscoveryTargets,
  readAnthropicMessagesReply,
  resolveProviderTargetCredentials,
  scanPromptTripwires,
  textMayGoTo,
  type PromptFramePresence,
  type PromptPacket,
  type ProviderDiscoveryTarget
} from "@debateai/providers";
import type { DeploymentMode } from "@debateai/register";

const MAX_RELAY_RESPONSE_BYTES = 256 * 1024;
const MAX_COMPLETION_CODE_POINTS = 16_000;
const DEFAULT_RELAY_TIMEOUT_MS = 180_000;
/**
 * The support chat's model is Claude Haiku 5.5 (V, 2026-10-12). Locally it is
 * reached through the Claude CLI relay asked for `--model haiku`, which reports
 * this id; hosted reaches the same model on Anthropic's own API.
 */
export const SUPPORT_RELAY_PROVIDER_REF = "development:claude-haiku-5.5" as const;
export const SUPPORT_RELAY_MODEL = "claude-haiku-5-5" as const;
/**
 * The Anthropic wire requires an answer bound. Claude Haiku 5.5 thinks by
 * default and its thinking counts against it, so the bound sits well above the
 * longest answer this module accepts (`MAX_COMPLETION_CODE_POINTS`).
 */
const SUPPORT_ANTHROPIC_MAX_TOKENS = 16_000;

/**
 * V-30 / task 12. The support chat calls ONE model, so its target set has one
 * member and its maker label is a constant. The label exists only so the
 * DEBATE path's own target parser and mode decision can be reused verbatim;
 * no register row reads it, and no panel is composed from it.
 */
const SUPPORT_MODEL_MAKER = "support" as const;

/** One printable header line — a DELIBERATE MIRROR of the rule `@debateai/crypto` enforces on the file. */
const PRINTABLE_HEADER_LINE = /^[\x20-\x7e]+$/u;

/** The relay's inline bearer, pinned exactly as it has always been. */
const RELAY_BEARER_LINE = /^Bearer [^\s]+$/u;

/**
 * The refusals a support model TARGET can raise at start-up that are this
 * module's OWN — everything else a bad target can produce comes from the debate
 * path and is listed in the kit beside the debate codes
 * (`PROVIDER_*`, task 10). An INVENTORY, pinned against the kit's §11 table by
 * test, so an operator is never met by a code the runbook does not name.
 */
export const SUPPORT_MODEL_STARTUP_REFUSAL_CODES = Object.freeze([
  "SUPPORT_MODEL_PATH_NOT_RATIFIED",
  "SUPPORT_MODEL_CREDENTIAL_ABSENT"
] as const);

export type SupportModelDeployment = Readonly<{
  mode: DeploymentMode;
  nodeEnv: string | undefined;
}>;

/**
 * The support chat's model target, in the two lawful shapes:
 *
 * - the ratified loopback relay, with its bearer inline (LOCAL mode only —
 *   hosted refuses it, see `parseSupportModelTargetJson`);
 * - a vendor's `https:` API, whose credential is DECLARED as an absolute path
 *   and resolved once, in memory, by `createSupportModelAdapter`. A local user
 *   may instead declare their own key inline, exactly as the debate path lets
 *   them (V-9(c)). A target on Anthropic's API host carries `adapterKind`: it
 *   is spoken over the native Messages wire, never the OpenAI-compatible one.
 */
export type SupportModelTarget = Readonly<{
  providerRef: string;
  baseUrl: string;
  model: string;
  authorizationHeader?: string;
  authorizationFile?: string;
  adapterKind?: typeof ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND;
  /**
   * Hosted: the Provider Register must list this address's company, confirmed, before it is asked, and it does not (`textMayGoTo`). The
   * API starts all the same, and nothing is sent there: every call over this target is answered as an unavailable model's
   * (`createSupportModelAdapter`).
   */
  companyNotListed?: true;
}>;

export type SupportModelUsage = Readonly<{
  input_tokens?: number;
  output_tokens?: number;
  cost_usd?: number;
}>;

/**
 * FW-B / B-I1 + D-I3. The port carries ONE framed PACKET, not a system string
 * and a list of turns. That is the fix, stated in the signature: there is no
 * longer a parameter through which a caller can hand this transport an
 * instruction and a visitor's words separately, so the only prompt it can post
 * is one `buildFramedPrompt` made (see `./prompt.ts`) and
 * `assertFramedPrompt` accepts.
 */
export interface SupportModelPort {
  complete(input: Readonly<{
    packet: PromptPacket;
    language: SupportLanguage;
    signal?: AbortSignal;
  }>): Promise<Readonly<{ text: string;usage?: SupportModelUsage }>>;
}

/**
 * A shipped transport: a port that also says how many diagnostics it could not
 * deliver, because a module holding a vendor credential may not write a log
 * line of its own (re-review finding 1).
 */
export interface SupportModelAdapter extends SupportModelPort {
  diagnosticFailures(): number;
}

export class SupportModelError extends TypedDomainError {
  constructor(code:
    | "SUPPORT_MODEL_UNAVAILABLE"
    | "SUPPORT_MODEL_PATH_NOT_RATIFIED"
    // Review finding 4: an API-shaped target with no credential at all. It is
    // the support chat's OWN extra rule — the debate path permits a target with
    // no credential — so it gets its own name instead of hiding inside the
    // not-ratified bucket with rows that are not targets at all.
    | "SUPPORT_MODEL_CREDENTIAL_ABSENT"
    // Review finding 3: the configured support model ref names no composed
    // model. The route layer has always had this name for the condition.
    | "SUPPORT_RELAY_NOT_COMPOSED"
    | "SUPPORT_DISABLED"
    // W10 (F1/F2 class member C): a completion the relay cut off at the token
    // bound. It is its OWN name, never UNAVAILABLE: the relay was available and
    // answered, the answer is simply incomplete, and serving its first half as
    // if it were whole is the failure this code exists to stop.
    | "SUPPORT_MODEL_LENGTH_EXCEEDED") {
    super(code,code);
    this.name = "SupportModelError";
  }
}

function unavailable(): never {
  throw new SupportModelError("SUPPORT_MODEL_UNAVAILABLE");
}

/** W10: the completion stopped because it hit the bound, not because it finished. */
function lengthExceeded(): never {
  throw new SupportModelError("SUPPORT_MODEL_LENGTH_EXCEEDED");
}

function notRatified(): never {
  throw new SupportModelError("SUPPORT_MODEL_PATH_NOT_RATIFIED");
}

function decodeTargetRow(source: string): Readonly<Record<string,unknown>> {
  let decoded: unknown;
  try {
    decoded = JSON.parse(source);
  } catch {
    notRatified();
  }
  if (decoded === null || typeof decoded !== "object" || Array.isArray(decoded)
    || Object.getPrototypeOf(decoded) !== Object.prototype) {
    notRatified();
  }
  return decoded as Readonly<Record<string,unknown>>;
}

/**
 * The relay target: the one ratified loopback relay, its bearer inline. Since
 * 2026-10-12 that relay is the Claude CLI asked for Claude Haiku 5.5 (it was the
 * Hermes GLM 5.3 Flash relay); the shape checks are the ones this function has
 * always made. It returns `undefined` instead of throwing only so that a row
 * which is not this shape can be tried as a vendor API below.
 */
function ratifiedRelayTarget(
  row: Readonly<Record<string,unknown>>
): ProviderDiscoveryTarget | undefined {
  // dev's support-preview development stack runs the SAME ratified relay on its
  // own loopback port (8894), flagged by one marker member. The marker is a
  // relay-only rule: it is read nowhere else, and a hosted deployment still
  // refuses every relay target through `assertDeploymentProviderTargets` below.
  const supportPreview = row.development_stack_profile === "support-preview";
  const expectedKeys = [
    "provider_ref","base_url","model","authorization_header",
    ...(supportPreview ? ["development_stack_profile"] : [])
  ];
  if (Object.keys(row).sort().join("\0") !== expectedKeys.sort().join("\0")) {
    return undefined;
  }
  if (row.provider_ref !== SUPPORT_RELAY_PROVIDER_REF
    || row.model !== SUPPORT_RELAY_MODEL
    || typeof row.base_url !== "string"
    || typeof row.authorization_header !== "string") {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(row.base_url);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:"
    || url.hostname !== "127.0.0.1"
    || url.port !== (supportPreview ? "8894" : "8794")
    || url.username !== ""
    || url.password !== ""
    || url.search !== ""
    || url.hash !== ""
    || url.pathname.replace(/\/+$/u,"") !== "/v1"
    || !RELAY_BEARER_LINE.test(row.authorization_header)) {
    return undefined;
  }
  return Object.freeze({
    providerRef: SUPPORT_RELAY_PROVIDER_REF,
    maker: SUPPORT_MODEL_MAKER,
    baseUrl: url.toString().replace(/\/$/u,""),
    model: SUPPORT_RELAY_MODEL,
    authorizationHeader: row.authorization_header
  });
}

/**
 * A vendor's own API, read by the DEBATE path's target parser over this one
 * row — the member set, the URL shape, the "a credential is named ONE way" rule
 * and the absolute-path rule are read from one place and cannot drift for
 * support. The raw source text is wrapped in an array rather than re-serialised,
 * so the bytes that are validated are the bytes the operator wrote.
 *
 * Two support-side rules on top: the endpoint is `https:` (the paid API path
 * V-9(c) names; a loopback model server is not admitted here), and a credential
 * must be declared — a support chat with no way to authenticate is a start-up
 * mistake, not a runtime surprise.
 */
function isApiShaped(baseUrl: unknown): boolean {
  if (typeof baseUrl !== "string") return false;
  try {
    return new URL(baseUrl).protocol === "https:";
  } catch {
    return false;
  }
}

/** Anthropic's API host, compared the way the providers package compares it. */
function isAnthropicApiHost(url: URL): boolean {
  return url.hostname.toLowerCase().replace(/\.$/u,"") === ANTHROPIC_API_HOST;
}

/**
 * The debate path takes a target's wire from its register row. The support chat
 * has no such row, so the wire follows the host: Anthropic's host is only ever
 * spoken natively (the package ties the two both ways), so a row on that host
 * is parsed as the Messages wire and must name exactly its one base URL, or the
 * parser refuses with `PROVIDER_ADAPTER_HOST_MISMATCH`.
 */
function namesAnthropicApi(baseUrl: unknown): boolean {
  if (typeof baseUrl !== "string") return false;
  try {
    return isAnthropicApiHost(new URL(baseUrl));
  } catch {
    return false;
  }
}

function apiVendorTarget(
  row: Readonly<Record<string,unknown>>,
  source: string
): ProviderDiscoveryTarget | undefined {
  if (typeof row.provider_ref !== "string" || row.provider_ref.trim() === "") return undefined;
  // Review finding 4: a row whose base URL is `https:` is unambiguously meant to
  // be an API target, so the parser's own typed refusal is the honest answer and
  // it travels out untouched. A row that is neither shape keeps this module's
  // `SUPPORT_MODEL_PATH_NOT_RATIFIED`, because for that row the parser's
  // complaint would be about a shape nobody was aiming at.
  const apiShaped = isApiShaped(row.base_url);
  let parsed: readonly ProviderDiscoveryTarget[];
  try {
    parsed = parseProviderDiscoveryTargets(`[${source}]`, [{
      providerRef: row.provider_ref,
      maker: SUPPORT_MODEL_MAKER,
      ...(namesAnthropicApi(row.base_url) ? { adapterKind: ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND } : {})
    }]);
  } catch (error) {
    if (apiShaped) throw error;
    return undefined;
  }
  const target = parsed[0];
  if (target === undefined) return undefined;
  if (new URL(target.baseUrl).protocol !== "https:") return undefined;
  if (target.authorizationHeader === undefined && target.authorizationFile === undefined) {
    throw new SupportModelError("SUPPORT_MODEL_CREDENTIAL_ABSENT");
  }
  return target;
}

/** The target as the support chat carries it: the maker label never leaves this module. */
function supportTarget(target: ProviderDiscoveryTarget): SupportModelTarget {
  return Object.freeze({
    providerRef: target.providerRef,
    baseUrl: target.baseUrl,
    model: target.model,
    ...(target.authorizationHeader === undefined
      ? {} : { authorizationHeader: target.authorizationHeader }),
    ...(target.authorizationFile === undefined
      ? {} : { authorizationFile: target.authorizationFile }),
    ...(target.adapterKind === undefined ? {} : { adapterKind: target.adapterKind })
  });
}

function providerView(target: SupportModelTarget): ProviderDiscoveryTarget {
  return Object.freeze({ ...target, maker: SUPPORT_MODEL_MAKER });
}

/**
 * V-30(1) / task 12. The support chat's model is CONFIGURATION, decided by the
 * same mode decision the debate path takes (`assertDeploymentProviderTargets`,
 * task 10) — never by a second copy of it:
 *
 * - HOSTED refuses a relay target for support exactly as it refuses one for
 *   debates, with the same typed codes and at start-up:
 *   `PROVIDER_BASE_URL_TLS_REQUIRED:`, `PROVIDER_TARGET_LOOPBACK_REFUSED:` and
 *   `PROVIDER_INLINE_CREDENTIAL_REFUSED:`, each naming the provider ref and
 *   nothing of the credential;
 * - LOCAL keeps today's relay path unchanged (the relays ARE the local
 *   deployment, V-9(c)) and additionally admits the user's own `https:` API.
 *
 * A row that is neither lawful shape keeps this module's own refusal,
 * `SUPPORT_MODEL_PATH_NOT_RATIFIED`.
 */
export function parseSupportModelTargetJson(
  source: string,
  deployment: SupportModelDeployment
): SupportModelTarget {
  const row = decodeTargetRow(source);
  const target = ratifiedRelayTarget(row) ?? apiVendorTarget(row, source) ?? notRatified();
  assertDeploymentProviderTargets([target], deployment);
  return deployment.mode !== "hosted" || textMayGoTo(target.baseUrl, target.model) ? supportTarget(target)
    : Object.freeze({ ...supportTarget(target), companyNotListed: true as const });
}

/** What the operator reads at start-up when the support target's company is not on the Register: the host, never the key. Else null. */
export function supportCompanyNotListedLine(target: SupportModelTarget | undefined): string | null {
  return target?.companyNotListed !== true ? null : JSON.stringify({
    kind: "DEBATEAI_SUPPORT_MODEL", event: "COMPANY_NOT_ON_REGISTER", host: new URL(target.baseUrl).hostname, model: target.model,
    meaning: "The support chat's own address is off: the Provider Register does not list this company for this model. Nothing is sent to it."
  });
}

function validMetric(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function readUsage(value: unknown): SupportModelUsage | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const row = value as Readonly<Record<string, unknown>>;
  const inputTokens = row.prompt_tokens;
  const outputTokens = row.completion_tokens;
  // V-30: the money a call cost travels under two names. `cost_usd` is what the
  // relay reports; `x_cost_usd` is the OpenAI-compatible extension the debate
  // gateway already reads from vendors (`usageSchema`, @debateai/providers), and
  // the support spend accounting (migration 0054's `cost_usd` column) is the
  // same column either way. A vendor that reports neither still reports tokens.
  // Review finding 6: `??` would stop at a `cost_usd` that is present and
  // unusable (a string, NaN, a negative), which is exactly when the second name
  // should be tried.
  const costUsd = validMetric(row.cost_usd) ? row.cost_usd : row.x_cost_usd;
  const usage: {
    input_tokens?: number;
    output_tokens?: number;
    cost_usd?: number;
  } = {};
  if (validMetric(inputTokens)) usage.input_tokens = inputTokens;
  if (validMetric(outputTokens)) usage.output_tokens = outputTokens;
  if (validMetric(costUsd)) usage.cost_usd = costUsd;
  return Object.keys(usage).length === 0 ? undefined : Object.freeze(usage);
}

async function readBoundedResponse(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (reader === undefined) {
    const raw = await response.text();
    if (Buffer.byteLength(raw,"utf8") > MAX_RELAY_RESPONSE_BYTES) unavailable();
    return raw;
  }
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > MAX_RELAY_RESPONSE_BYTES) {
        await reader.cancel("SUPPORT_RELAY_RESPONSE_TOO_LARGE");
        unavailable();
      }
      chunks.push(Buffer.from(next.value));
    }
    return Buffer.concat(chunks,total).toString("utf8");
  } finally {
    reader.releaseLock();
    for (const chunk of chunks) chunk.fill(0);
  }
}

export type SupportModelAdapterInput = Readonly<{
  baseUrl: string;
  authorizationHeader: string;
  model: string;
  timeoutMs?: number;
  fetchImplementation?: typeof fetch;
  /**
   * The caller's typed diagnostic sink (`reportSupportDiagnostic` in the API's
   * composition). A seam, never a `console` call of this module's own: a module
   * that handles a vendor credential must not be able to write a log line.
   */
  reportDiagnostic?: (diagnostic: Readonly<{ code: string }>) => void;
}>;

/**
 * How one call is said and how its reply is read. The two wires differ ONLY
 * here; the door, the post itself, the bounded response, the truncation check,
 * the usage read and the tripwires are one implementation (`SupportHttpAdapter`).
 * The endpoint path is named at the post, in `complete()`, beside the door —
 * where the architecture scan (`support-posts-through-the-door`) looks for it.
 *
 * `reply` hands back the body in the chat-completions shape the shared reading
 * takes (`choices[0].message.content`, `choices[0].finish_reason`, `usage`).
 */
type SupportWire = Readonly<{
  anthropic: boolean;
  request(input: Readonly<{
    credential: string;
    model: string;
    packet: PromptPacket;
  }>): Readonly<{ headers: Record<string,string>; body: string }>;
  reply(decoded: unknown): unknown;
}>;

/** The OpenAI-compatible wire: the relay and every vendor before Anthropic. */
const CHAT_COMPLETIONS_WIRE: SupportWire = Object.freeze({
  anthropic: false,
  request: ({ credential, model, packet }) => Object.freeze({
    headers: { "content-type": "application/json", authorization: credential },
    // The packet the door just accepted, on the wire verbatim. Nothing is
    // appended, re-ordered or re-labelled here: the bytes a test reads off
    // this body are the bytes `buildFramedPrompt` produced.
    body: JSON.stringify({ model, stream: false, messages: packet.messages })
  }),
  reply: (decoded) => decoded
});

/**
 * Anthropic's native Messages wire, the one the debate path's
 * `AnthropicMessagesProviderGateway` speaks: the body, the headers (`x-api-key`
 * carries the bare key) and the reply reading are the providers package's own,
 * so the support chat cannot say this wire differently. The packet's system
 * message becomes `system`; its user turn is sent unchanged. No level is asked,
 * so Claude Haiku 5.5 thinks at its own default. A refusal, a tool call or an
 * unknown stop is an answer this chat cannot serve: UNAVAILABLE. A `max_tokens`
 * stop arrives as the `length` finish reason and takes the shared truncation path.
 */
const ANTHROPIC_MESSAGES_WIRE: SupportWire = Object.freeze({
  anthropic: true,
  request: ({ credential, model, packet }) => Object.freeze({
    headers: anthropicMessagesRequestHeaders(credential),
    body: anthropicMessagesRequestBody({
      model,
      maxTokens: SUPPORT_ANTHROPIC_MAX_TOKENS,
      thinkingLevel: THINKING_LEVEL_DEFAULT_ONLY,
      messages: packet.messages
    })
  }),
  reply: (decoded) => {
    const reply = readAnthropicMessagesReply(decoded);
    if (reply.failure !== null) unavailable();
    return reply.normalized;
  }
});

/**
 * What a transport accepts and which wire it speaks, and nothing else about it.
 * The shipped transports differ ONLY here; everything else is one
 * implementation.
 *
 * `reportsCost` says whether a reply from this transport is EXPECTED to carry
 * the money a call cost. The relay reports it; a vendor API usually does not,
 * and the absence is announced rather than written to the database as silence
 * (review finding 2).
 */
type SupportTransportPolicy = Readonly<{
  acceptsUrl(url: URL): boolean;
  acceptsHeader(value: string): boolean;
  reportsCost: boolean;
  wire: SupportWire;
}>;

/** The path a chat-completions base URL must carry. */
const CHAT_COMPLETIONS_PATH = "/v1" as const;

function normalizedPath(url: URL): string {
  return url.pathname.replace(/\/+$/u,"");
}

/** Today's relay rule, unchanged: cleartext loopback, any port, the path IS `/v1`. */
const RELAY_TRANSPORT: SupportTransportPolicy = Object.freeze({
  acceptsUrl: (url: URL) => url.protocol === "http:"
    && url.hostname === "127.0.0.1"
    && normalizedPath(url) === CHAT_COMPLETIONS_PATH,
  acceptsHeader: (value: string) => RELAY_BEARER_LINE.test(value),
  reportsCost: true,
  wire: CHAT_COMPLETIONS_WIRE
});

/**
 * The paid vendor API: TLS only, and any single printable header line — the
 * scheme word is the vendor's business, and the custody reader has already
 * enforced the same shape on the file's contents.
 *
 * Review finding 1: the path ENDS WITH `/v1`, which is what
 * `normalizedProviderBaseUrl` and the kit's §11 have always required. Demanding
 * that the path BE `/v1` locked out every vendor whose OpenAI-compatible
 * endpoint sits under a prefix — `openrouter.ai/api/v1`, `api.groq.com/openai/v1`
 * — after they had passed the parser and the hosted assertion.
 *
 * Never Anthropic's host: an Anthropic key is only ever sent over the native
 * wire below, exactly as the debate path ties the two.
 */
const API_TRANSPORT: SupportTransportPolicy = Object.freeze({
  acceptsUrl: (url: URL) => url.protocol === "https:"
    && normalizedPath(url).endsWith(CHAT_COMPLETIONS_PATH)
    && !isAnthropicApiHost(url),
  acceptsHeader: (value: string) => PRINTABLE_HEADER_LINE.test(value) && value === value.trim(),
  reportsCost: false,
  wire: CHAT_COMPLETIONS_WIRE
});

function isBareAnthropicKey(value: string): boolean {
  try {
    assertAnthropicCredentialShape(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Anthropic's API (Claude Haiku 5.5): exactly its one base URL, and a credential
 * that is the bare key — a value still carrying a scheme word ("Bearer …") is a
 * file written for the other wire. Anthropic reports tokens and no money.
 */
const ANTHROPIC_TRANSPORT: SupportTransportPolicy = Object.freeze({
  acceptsUrl: (url: URL) => `${url.origin}${normalizedPath(url)}` === ANTHROPIC_MESSAGES_BASE_URL,
  acceptsHeader: isBareAnthropicKey,
  reportsCost: false,
  wire: ANTHROPIC_MESSAGES_WIRE
});

class SupportHttpAdapter implements SupportModelPort {
  readonly #baseUrl: string;
  readonly #authorizationHeader: string;
  readonly #model: string;
  readonly #timeoutMs: number;
  readonly #fetch: typeof fetch;
  readonly #transport: SupportTransportPolicy;
  readonly #report: ((diagnostic: Readonly<{ code: string }>) => void) | undefined;
  #diagnosticFailures = 0;

  constructor(input: SupportModelAdapterInput, transport: SupportTransportPolicy) {
    let url: URL;
    try {
      url = new URL(input.baseUrl);
    } catch {
      throw new SupportModelError("SUPPORT_MODEL_PATH_NOT_RATIFIED");
    }
    const timeoutMs = input.timeoutMs ?? DEFAULT_RELAY_TIMEOUT_MS;
    if (!transport.acceptsUrl(url)
      || url.username !== ""
      || url.password !== ""
      || url.search !== ""
      || url.hash !== ""
      || !transport.acceptsHeader(input.authorizationHeader)
      || input.model.trim() === ""
      || input.model !== input.model.trim()
      || !Number.isSafeInteger(timeoutMs)
      || timeoutMs < 1
      || timeoutMs > DEFAULT_RELAY_TIMEOUT_MS) {
      throw new SupportModelError("SUPPORT_MODEL_PATH_NOT_RATIFIED");
    }
    this.#baseUrl = url.toString().replace(/\/$/u,"");
    this.#authorizationHeader = input.authorizationHeader;
    this.#model = input.model;
    this.#timeoutMs = timeoutMs;
    this.#fetch = input.fetchImplementation ?? fetch;
    this.#transport = transport;
    this.#report = input.reportDiagnostic;
  }

  /**
   * Review finding 2(a). A vendor that answered and reported no money leaves the
   * support row's `cost_usd` NULL, which is indistinguishable from a call that
   * cost nothing. Until the cost envelope lands (V-28, task 11) the honest
   * minimum is to SAY so, once per call, under a typed code, through the
   * caller's own diagnostic reporter — this module writes no log line itself.
   */
  #reportMissingCost(usage: SupportModelUsage | undefined): void {
    if (this.#transport.reportsCost || usage?.cost_usd !== undefined) return;
    this.#reportDiagnostic("SUPPORT_MODEL_COST_UNREPORTED");
  }

  /**
   * FW-B / B-I1, layer 5. The frame plants a per-call canary and a boundary
   * marker; without a scan they are decoration. This is the same
   * `scanPromptTripwires` the provider gateway runs, over the same
   * `PromptFramePresence` the door just read, so the support chat is measured by
   * the instrument the debate lane is measured by.
   *
   * SIGNALS, never gates (the owner's word): nothing here refuses a call or
   * changes an answer — the visitor is served exactly what they would have been
   * served. Constraint 6 governs what travels: the signal's typed code and
   * nothing else. The support diagnostic sink carries a code only, so the field
   * name and the capped count stay inside the scan; no material, no answer, no
   * excerpt and no offset can reach a log line from here.
   */
  #reportTripwires(frame: PromptFramePresence, answer: string): void {
    for (const signal of scanPromptTripwires({ frame, contractId: frame.contractId, answer })) {
      this.#reportDiagnostic(`SUPPORT_PROMPT_TRIPWIRE:${signal.signal}`);
    }
  }

  /**
   * Re-review finding 1: the sink is the CALLER's code, and these calls sit
   * inside `complete()`'s own `try`. Unguarded, a sink that throws turned a
   * vendor answer that had already been paid for into SUPPORT_MODEL_UNAVAILABLE
   * and opened the degraded circuit — a broken log line costing money and an
   * answer. The guard SWALLOWS AND COUNTS rather than falling back to a log
   * line, because this module holds a vendor credential and is pinned to
   * contain no `console.` at all; the count is the record it is allowed to
   * keep, and `diagnosticFailures()` is how a caller or a test reads it.
   */
  #reportDiagnostic(code: string): void {
    try {
      this.#report?.({ code });
    } catch {
      this.#diagnosticFailures += 1;
    }
  }

  /** How many diagnostics this adapter could not deliver. Never resets. */
  diagnosticFailures(): number {
    return this.#diagnosticFailures;
  }

  async complete(input: Parameters<SupportModelPort["complete"]>[0]) {
    /**
     * THE DOOR — the same `assertFramedPrompt` the provider gateway holds, run
     * before the first byte leaves the process, so "no call site can assemble a
     * prompt without the frame" is a property of this transport and not of a
     * list of remembered callers (V-11 addendum, layer 1).
     *
     * OUTSIDE the try on purpose. A frame refusal is a defect at a call site,
     * not a vendor being unavailable: swallowed into SUPPORT_MODEL_UNAVAILABLE
     * it would degrade one visitor's answer and open the circuit, and the
     * mistake would look like an outage. It travels as its own typed
     * `PROMPT_FRAME_*` code instead — now in the operational alphabet (F-I2).
     */
    const frame = assertFramedPrompt(input.packet);
    try {
      const timeoutSignal = AbortSignal.timeout(this.#timeoutMs);
      const signal = input.signal === undefined
        ? timeoutSignal : AbortSignal.any([input.signal,timeoutSignal]);
      const wire = this.#transport.wire;
      const request = wire.request({
        credential: this.#authorizationHeader,
        model: this.#model,
        packet: input.packet
      });
      const response = await this.#fetch(wire.anthropic
        ? `${this.#baseUrl}${ANTHROPIC_MESSAGES_PATH}`
        : `${this.#baseUrl}/chat/completions`,{
        method: "POST",
        headers: request.headers,
        signal,
        body: request.body
      });
      if (!response.ok) unavailable();
      const raw = await readBoundedResponse(response);
      const replied = wire.reply(JSON.parse(raw));
      if (typeof replied !== "object" || replied === null || Array.isArray(replied)) unavailable();
      const decoded = replied as Readonly<Record<string, unknown>>;
      const choices = decoded.choices;
      const first = Array.isArray(choices) ? choices[0] : undefined;
      const message = typeof first === "object" && first !== null
        ? (first as Readonly<Record<string, unknown>>).message : undefined;
      const content = typeof message === "object" && message !== null
        ? (message as Readonly<Record<string, unknown>>).content : undefined;
      // W10: read BEFORE the content checks. A truncated answer is a non-empty
      // string of the right length, so every check below passes and the fragment
      // is served as a complete answer. The chat-completions wire sends no
      // `max_tokens`, so the cap that produces it is the relay's own and invisible
      // from here; the Anthropic wire's own bound arrives as the same `length` —
      // the finish reason is the only signal that it happened.
      const finishReason = typeof first === "object" && first !== null
        ? (first as Readonly<Record<string, unknown>>).finish_reason : undefined;
      if (finishReason === "length") lengthExceeded();
      if (typeof content !== "string"
        || content.trim() === ""
        || [...content].length > MAX_COMPLETION_CODE_POINTS) unavailable();
      const text = content.trim();
      const usage = readUsage(decoded.usage);
      this.#reportMissingCost(usage);
      this.#reportTripwires(frame,text);
      return Object.freeze({
        text,
        ...(usage === undefined ? {} : { usage })
      });
    } catch (error) {
      if (error instanceof SupportModelError) throw error;
      unavailable();
    }
  }
}

/** Today's local-mode transport: the ratified loopback relay, unchanged. */
export class RelayAdapter extends SupportHttpAdapter {
  constructor(input: SupportModelAdapterInput) {
    super(input,RELAY_TRANSPORT);
  }
}

/**
 * V-30(1) / task 12: the paid vendor API — the ONLY transport the hosted
 * deployment can reach a support model through. It supersedes the dormant
 * `KeyBasedAdapter` seam, which existed to refuse this path until it was ruled.
 */
export class ApiVendorAdapter extends SupportHttpAdapter {
  constructor(input: SupportModelAdapterInput) {
    super(input,API_TRANSPORT);
  }
}

/** The paid vendor API on Anthropic's native wire: Claude Haiku 5.5 (V, 2026-10-12). */
export class AnthropicMessagesAdapter extends SupportHttpAdapter {
  constructor(input: SupportModelAdapterInput) {
    super(input,ANTHROPIC_TRANSPORT);
  }
}

/** The target's credential: inline, or its declared file resolved through the custody-checked loader. */
function supportTargetAuthorizationHeader(
  target: SupportModelTarget,
  readAuthorizationHeader: (path: string) => string
): string | undefined {
  return target.authorizationFile === undefined
    ? target.authorizationHeader
    : resolveProviderTargetCredentials(
      [providerView(target)],readAuthorizationHeader
    )[0]?.authorizationHeader;
}

/**
 * P2L Task 19 (pre-flight PF-L36): the key the HOSTED fast language check borrows — the support target's own
 * Anthropic key, read at the API's question-language boot step through the same custody loader this module's adapter
 * uses, and through the same shape check. `undefined` when there is no target or it is not the Anthropic Messages wire
 * on Anthropic's own base URL (the relay, another vendor): then the hosted fast check stays off. No other key exists.
 */
export function supportAnthropicMessagesKey(
  target: SupportModelTarget | undefined,
  readAuthorizationHeader: (path: string) => string
): string | undefined {
  if (target === undefined || target.adapterKind !== ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND
    || target.baseUrl !== ANTHROPIC_MESSAGES_BASE_URL) return undefined;
  const key = supportTargetAuthorizationHeader(target, readAuthorizationHeader);
  if (key === undefined) notRatified();
  assertAnthropicCredentialShape(key);
  return key;
}

/**
 * The one place a parsed support target becomes a live transport.
 *
 * A declared credential FILE is resolved through task 10b's loader
 * (`resolveProviderTargetCredentials` over `readCustodyAuthorizationHeader`),
 * so the support chat reads a vendor key under exactly the custody contract
 * every other secret file obeys, and its refusals name the provider ref and a
 * code from a closed set — never the path, never a byte of the credential. The
 * resolved header is held in a private field of the adapter and appears in no
 * property, no serialisation and no log line.
 */
export function createSupportModelAdapter(
  target: SupportModelTarget,
  options: Readonly<{
    readAuthorizationHeader: (path: string) => string;
    timeoutMs?: number;
    fetchImplementation?: typeof fetch;
    reportDiagnostic?: (diagnostic: Readonly<{ code: string }>) => void;
  }>
): SupportModelAdapter {
  // Its key is not read either.
  if (target.companyNotListed === true) return Object.freeze({ complete: async () => unavailable(), diagnosticFailures: () => 0 });
  const authorizationHeader = supportTargetAuthorizationHeader(target, options.readAuthorizationHeader);
  if (authorizationHeader === undefined) notRatified();
  const input: SupportModelAdapterInput = {
    baseUrl: target.baseUrl,
    authorizationHeader,
    model: target.model,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.fetchImplementation === undefined
      ? {} : { fetchImplementation: options.fetchImplementation }),
    ...(options.reportDiagnostic === undefined
      ? {} : { reportDiagnostic: options.reportDiagnostic })
  };
  // The transport follows the target's own protocol and wire, which the parse
  // and the mode decision above have already ruled lawful for this deployment.
  if (new URL(target.baseUrl).protocol !== "https:") return new RelayAdapter(input);
  if (target.adapterKind !== ANTHROPIC_MESSAGES_HTTP_ADAPTER_KIND) return new ApiVendorAdapter(input);
  // The debate path's own refusal for a key file written for the other wire
  // ("Bearer …"): named here, at start-up, rather than as an unratified path or
  // as a 401 on every visitor's question. It names nothing of the value.
  assertAnthropicCredentialShape(authorizationHeader);
  return new AnthropicMessagesAdapter(input);
}
