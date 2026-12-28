/** One opt-in private preview test; normal provider/roster behavior stays unchanged. */
import { createHash, randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import {
  LENGTH_GUIDANCE_START, THINKING_LEVEL_DEFAULT_ONLY, TypedDomainError, answerRoomTokens, debateRoleFromCallSiteKey, lengthCallStepOf,
  lengthStartWordsOf, reportFamilyCallOf, storyShortWordsSum, storytellerAnswerRoomTokens
} from "@debateai/kernel";
import type { CallBound, ProviderCallRequest, ProviderDiscoveryTarget, ProviderGateway } from "./index.js";
import { assertFramedPrompt } from "./prompt-frame.js";
import type { StructureRepairRoute } from "./structure-repair.js";
import { ProviderSentBilledFailure, ProviderUnbilledRefusal } from "./unbilled-refusal.js";
import { PREVIEW_TURNED_AWAY, type PreviewTurnedAway } from "./preview-gate-state.js";
import { createPreviewRemainingRpcPort, previewGateOffersFinalWriterTier, type PreviewGateRemaining, type PreviewRemainingPort } from "./preview-remaining.js";
import { keepUntakenMarked } from "./kept-answer-mark.js";
import { askBeforeSendingAgainOf } from "./send-again-mark.js";
import { keptModelsPass } from "./kept-model-pass.js";
import { NO_BUSY_COORDINATION, type PreviewBusyCoordinator } from "./preview-busy.js";
import {
  PREVIEW_ANTHROPIC_COUNT_TOKENS_URL, PREVIEW_ANTHROPIC_MESSAGES_URL, PREVIEW_CALL_TIER_LIMITS,
  OPENAI_CHAT_COMPLETIONS_URL, OPENAI_REQUIRED_MEMBERS, PREVIEW_DEEPINFRA_BASE_URL, PREVIEW_MODEL_ROWS, PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL,
  PREVIEW_REQUEST_BODY_MAX_BYTES, previewCallTierOfBody, previewModelRow, previewModelRowForRef, previewNanoUsdText,
  previewProviderOutputTokensMember,
  previewRefsAreReviewedSet, previewReservationNanoUsd, previewRostersHonourMakerRule, previewStorytellerOutputCap,
  previewTierOutputBound, type PreviewCallTier, type PreviewEffort, type PreviewModelRow, type PreviewOutputTokensMember,
  type PreviewPromptCacheForm, type PreviewProviderName
} from "./preview-models.js";
import { PROMPT_CACHE_KEY_HEX_CHARS, promptCacheMembersRemoved } from "./prompt-cache.js";
import { companyOnRegister, previewRowMayBeAsked, textMayGoTo } from "./register-companies.js";
import { previewFinalWriterAsk, previewFinalWriterRoleOf, type PreviewFinalWriterPlan } from "./preview-final-writer.js";
import {
  parsePreviewThinkingLevels, previewThinkingLevelBelow, previewThinkingLevelFor, previewThinkingLevelOnRequest,
  previewThinkingStepOf, type PreviewThinkingLevels
} from "./preview-thinking.js";
import type { PreviewGateSettings } from "./preview-line-up.js";
import {
  PERPLEXITY_SEARCH_REQUEST_MAX_BYTES, PERPLEXITY_SEARCH_REQUEST_NANO_USD, PERPLEXITY_SEARCH_URL, PERPLEXITY_SEARCH_VENDOR,
  perplexitySearchBodyAccepted
} from "./perplexity-search.js";

export const PREVIEW_GLM_MODEL = "zai-org/GLM-5.3-Flash" as const;
export const PREVIEW_GLM_PROVIDER_REF = "preview:fixture-a" as const;
/**
 * The sealed two-GLM register's refs (synthesis writer + checker on one maker). Kept for the v1
 * publish kit (byte for byte) and for runs pinned to that register; the multi-model set is
 * PREVIEW_REVIEWED_PROVIDER_REFS (preview-models.ts).
 */
export const PREVIEW_GLM_PROVIDER_REFS = Object.freeze([PREVIEW_GLM_PROVIDER_REF, "preview:fixture-b"] as const);
export const PREVIEW_GLM_BASE_URL = PREVIEW_DEEPINFRA_BASE_URL;
/**
 * Every preview call's deadline (previewCallBound). Slow answer (owner ruling 2026-10-12): the GATE decides when a
 * vendor call has taken too long (its CALL_DEADLINE_SECONDS, 1,200 s, and it answers within REPLY_TIMEOUT_SECONDS,
 * that plus 30 s), so the app waits 30 s longer than the gate's reply: 1,260 s. It was 600 s, the gate's old deadline,
 * and a MiMo story at 17 tokens a second ran past both.
 */
export const PREVIEW_GLM_DEADLINE_MS = 1_260_000 as const;
/** The gate socket's own idle timeout: past the app's deadline, so the app's abort always ends a call first. */
export const PREVIEW_GATE_IPC_TIMEOUT_MS = PREVIEW_GLM_DEADLINE_MS + 30_000;
/** How long a gate queues a call for one of its slots before refusing it (preview_budget_authority.py SLOT_WAIT_SECONDS). */
export const PREVIEW_GATE_SLOT_WAIT_MS = 60_000 as const;
export const PREVIEW_GLM_GENERATION_TOKEN_FLOOR = 8192 as const;
/** GLM's row bound; every row's own bound is PreviewModelRow.outputBound. */
export const PREVIEW_GLM_OUTPUT_RESERVATION = 32_768 as const;
export const PREVIEW_GLM_TARGET = Object.freeze({
  provider_ref: PREVIEW_GLM_PROVIDER_REF, base_url: PREVIEW_GLM_BASE_URL, model: PREVIEW_GLM_MODEL,
  input_price_micros_per_million: 150_000, output_price_micros_per_million: 500_000,
  thinking_parameter: "reasoning_effort", thinking_levels: Object.freeze(["high"]), context_window_tokens: 1_048_576
});
/**
 * Contract A §6. Two accepted forms:
 * - the legacy five keys with `free_model_ids: ["zai-org/GLM-5.3-Flash"]`, meaning free = premium = [GLM]
 *   (so the server's current configuration keeps booting until the owner edits it);
 * - six keys with `free_model_ids` and `premium_model_ids`, each a non-empty list of unique reviewed
 *   model ids; when the two lists together name two or more makers, EACH names two or more.
 * Parsed, both forms carry both lists.
 *
 * PR B: the six-key form may also carry `anthropic_budget_socket`, the Anthropic gate's socket (same
 * folder and pattern, never the DeepInfra socket). A roster naming an Anthropic model requires it.
 * `budget_socket` stays the DeepInfra gate's. Every gate is asked with the one `scope_id`.
 *
 * Spec 2026-10-12 §4.2: either form may also carry the optional `thinking_levels` table (the owner's levels per AI and
 * per step, preview-thinking.ts). It is absent in today's configuration, and then every request is today's.
 */
export interface PreviewProviderTestConfig {
  readonly deployment: "v3-preview";
  readonly free_model_ids: readonly string[];
  readonly premium_model_ids: readonly string[];
  readonly requested_thinking_level: "high";
  readonly budget_socket: string;
  readonly scope_id: string;
  readonly anthropic_budget_socket?: string;
  /** The NanoGPT gate's socket (nanogpt-budget-v1.sock). A roster naming its model requires it. */
  readonly nanogpt_budget_socket?: string;
  /** The OpenAI gate's socket (openai-budget-v1.sock). A roster naming its model requires it. */
  readonly openai_budget_socket?: string;
  /**
   * Perplexity plan 2026-10-30, task W2-1: the web search gate's socket (README-perplexity.md: perplexity-budget-v1.sock).
   * Search is a gate, never a model provider: no roster names it, and absent, no debate searches the web.
   */
  readonly perplexity_budget_socket?: string;
  /** Spec 2026-10-12 §4.2: the owner's thinking-level table, keyed by reviewed model id; absent = every row's default. */
  readonly thinking_levels?: PreviewThinkingLevels;
  /**
   * The gates whose installed program takes the prompt-cache members (preview-models.ts `PreviewPromptCacheForm`): a list
   * of "deepinfra", "nanogpt" and "openai", each once and each with its socket here. A gate is installed on the server
   * apart from the app, so the app sends a cache member only to a gate this list names, and only for a row whose own
   * switch is on (`previewTargetGatewayControls`). Absent: no gate takes them, and every body is today's.
   */
  readonly cache_member_gates?: readonly PreviewCacheMemberGate[];
}
/** The gates that can take a prompt-cache member: the providers with a form in PREVIEW_PROMPT_CACHE_FORMS_BY_PROVIDER. */
export type PreviewCacheMemberGate = "deepinfra" | "nanogpt" | "openai";
export const PREVIEW_CACHE_MEMBER_GATES: readonly PreviewCacheMemberGate[] = Object.freeze(["deepinfra", "nanogpt", "openai"]);
/** Whether this setting says the provider's gate takes the prompt-cache members. */
export function previewGateTakesCacheMembers(config: Readonly<{ cache_member_gates?: readonly string[] }> | undefined,
  provider: PreviewProviderName): boolean {
  return config?.cache_member_gates?.includes(provider) === true;
}
/** Each non-DeepInfra provider's optional socket key (a later provider adds its own key here). */
export const PREVIEW_PROVIDER_SOCKET_KEYS: Readonly<{ anthropic: "anthropic_budget_socket"; nanogpt: "nanogpt_budget_socket";
  openai: "openai_budget_socket" }> =
  Object.freeze({ anthropic: "anthropic_budget_socket", nanogpt: "nanogpt_budget_socket", openai: "openai_budget_socket" });
/**
 * Perplexity plan W2-1: every spending gate the app can call: the model providers' gates and the web search gate. The
 * search gate is not a model provider (PreviewProviderName stays the providers with model rows).
 */
export type PreviewGateName = PreviewProviderName | typeof PERPLEXITY_SEARCH_VENDOR;
/** The web search gate's optional socket key. */
export const PREVIEW_SEARCH_SOCKET_KEY = "perplexity_budget_socket" as const;
/** Each non-DeepInfra gate's optional socket key: the providers' keys, then the search gate's. */
export const PREVIEW_GATE_SOCKET_KEYS: Readonly<Record<Exclude<PreviewGateName, "deepinfra">,
  "anthropic_budget_socket" | "nanogpt_budget_socket" | "openai_budget_socket" | "perplexity_budget_socket">> =
  Object.freeze({ ...PREVIEW_PROVIDER_SOCKET_KEYS, perplexity: PREVIEW_SEARCH_SOCKET_KEY });
const PREVIEW_SOCKET_PATTERN = /^\/run\/debateai-v3-preview\/[a-z0-9-]+\.sock$/u;
/**
 * The gate socket a provider's calls go through under this config, or undefined when it has none. Addition D16: only the
 * gate part is read, so the env's sockets-only form (PreviewGateSettings) fits as well as a whole config.
 */
export function previewProviderSocket(config: PreviewGateSettings, provider: PreviewProviderName): string | undefined {
  return provider === "deepinfra" ? config.budget_socket : config[PREVIEW_PROVIDER_SOCKET_KEYS[provider]];
}
/** Perplexity plan W2-1: any gate's socket under this config (a provider's, or the web search gate's), or undefined. */
export function previewGateSocket(config: PreviewGateSettings, gate: PreviewGateName): string | undefined {
  return gate === "deepinfra" ? config.budget_socket : config[PREVIEW_GATE_SOCKET_KEYS[gate]];
}
/** What the target check needs; the legacy five-key literal (v1 publish kit) still fits it. */
export type PreviewTargetRosters = Readonly<Partial<PreviewProviderTestConfig> & { free_model_ids: readonly string[] }>;
function refused(): never { throw new TypeError("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID"); }
const LEGACY_CONFIG_KEYS = ["budget_socket", "deployment", "free_model_ids", "requested_thinking_level", "scope_id"];
const CONFIG_KEYS = [...LEGACY_CONFIG_KEYS, "premium_model_ids"].sort();
/** Addition D14 (owner 2026-10-22): the sockets-only form, the five keys less the roster (plus optional provider sockets). */
const SOCKETS_ONLY_CONFIG_KEYS = LEGACY_CONFIG_KEYS.filter(key => key !== "free_model_ids");
const OPTIONAL_SOCKET_KEYS: readonly string[] = Object.values(PREVIEW_GATE_SOCKET_KEYS);
function reviewedRoster(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > PREVIEW_MODEL_ROWS.length
    || value.some(id => previewModelRow(id) === undefined) || new Set(value).size !== value.length) return refused();
  return Object.freeze([...value as string[]]);
}
/**
 * Addition D14-D15 (owner 2026-10-22) — THE ONE KEY CHECK BEHIND BOTH ENV PARSERS. `parsePreviewProviderTestConfig`
 * (today's exact behaviour) and `parsePreviewEnvironmentConfig` (preview-line-up.ts, the three forms) both read the env
 * text through this function, so the two can never drift. Internal to the providers package: no other caller.
 *
 * Returns the gate part (deployment, the fixed wire word, every gate socket, the scope) and, for the two forms that carry
 * rosters (the legacy five keys, the six keys), today's whole config; `config: null` for the sockets-only form (D14),
 * which may carry no table (a table without rosters is never meant). Throws PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID,
 * or the thinking parser's own PREVIEW_THINKING_LEVELS_INVALID, exactly where today's parser did.
 */
export function readPreviewEnvironmentSource(source: string): Readonly<{ gate: PreviewGateSettings; config: PreviewProviderTestConfig | null }> {
  let value: unknown; try { value = JSON.parse(source); } catch { return refused(); }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return refused();
  const row = value as Record<string, unknown>;
  // Spec 2026-10-12 §4.2: `thinking_levels` is an optional key on both roster forms, so the key checks look past it, as
  // they look past `cache_member_gates`, an optional key of every form (cacheMemberGates checks it).
  const own = Object.keys(row).filter(key => key !== "thinking_levels" && key !== "cache_member_gates");
  const keys = [...own].sort().join(",");
  const legacy = keys === LEGACY_CONFIG_KEYS.join(",");
  const socketKeys = own.filter(key => OPTIONAL_SOCKET_KEYS.includes(key));
  const baseKeys = own.filter(key => !OPTIONAL_SOCKET_KEYS.includes(key)).sort().join(",");
  const socketsOnly = baseKeys === SOCKETS_ONLY_CONFIG_KEYS.join(",");
  if ((!legacy && !socketsOnly && baseKeys !== CONFIG_KEYS.join(",")) || row.deployment !== "v3-preview" || row.requested_thinking_level !== "high"
    || typeof row.budget_socket !== "string" || !PREVIEW_SOCKET_PATTERN.test(row.budget_socket)
    || typeof row.scope_id !== "string" || !/^[a-z0-9][a-z0-9-]{0,95}$/u.test(row.scope_id)) return refused();
  // Each provider's own socket: the same folder and pattern, and never another gate's socket.
  const sockets = [row.budget_socket, ...socketKeys.map(key => row[key])];
  if (socketKeys.some(key => typeof row[key] !== "string" || !PREVIEW_SOCKET_PATTERN.test(row[key] as string))
    || new Set(sockets).size !== sockets.length) return refused();
  const providerSockets = Object.fromEntries(socketKeys.sort().map(key => [key, row[key] as string]));
  const cacheGates = Object.hasOwn(row, "cache_member_gates") ? cacheMemberGates(row.cache_member_gates, providerSockets) : undefined;
  const gate: PreviewGateSettings = Object.freeze({ deployment: "v3-preview", requested_thinking_level: "high",
    budget_socket: row.budget_socket, scope_id: row.scope_id, ...providerSockets,
    ...(cacheGates === undefined ? {} : { cache_member_gates: cacheGates }) });
  // Addition D14: the sockets-only form names no line-up, so it may carry no table either.
  if (socketsOnly) return Object.hasOwn(row, "thinking_levels") ? refused() : Object.freeze({ gate, config: null });
  if (legacy && (!Array.isArray(row.free_model_ids) || row.free_model_ids.length !== 1 || row.free_model_ids[0] !== PREVIEW_GLM_MODEL)) return refused();
  const free = reviewedRoster(row.free_model_ids);
  const premium = legacy ? free : reviewedRoster(row.premium_model_ids);
  if (!previewRostersHonourMakerRule(free, premium)) return refused();
  // Spec 2026-10-12 §4.2: a bad table throws PREVIEW_THINKING_LEVELS_INVALID from the parser, unwrapped, so the boot error names it.
  const config: PreviewProviderTestConfig = Object.freeze({ deployment: "v3-preview", free_model_ids: free, premium_model_ids: premium,
    requested_thinking_level: "high", budget_socket: row.budget_socket, scope_id: row.scope_id,
    ...providerSockets,
    ...(cacheGates === undefined ? {} : { cache_member_gates: cacheGates }),
    ...(row.thinking_levels === undefined ? {} : { thinking_levels: parsePreviewThinkingLevels(row.thinking_levels) }) });
  // A roster model whose provider has no gate socket here could never be called: refuse to boot.
  if ([...free, ...premium].some(id => previewProviderSocket(config, previewModelRow(id)!.provider) === undefined)) return refused();
  return Object.freeze({ gate, config });
}
/**
 * `cache_member_gates`, read strictly: a list of 1 to 3 gate names from PREVIEW_CACHE_MEMBER_GATES, each once, in that
 * list's order, and each a gate this setting has a socket for (the DeepInfra gate always has one). Anything else refuses
 * the whole setting, as any other bad key does.
 */
function cacheMemberGates(value: unknown, providerSockets: Readonly<Record<string, string>>): readonly PreviewCacheMemberGate[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > PREVIEW_CACHE_MEMBER_GATES.length
    || value.some(name => !(PREVIEW_CACHE_MEMBER_GATES as readonly unknown[]).includes(name)) || new Set(value).size !== value.length) return refused();
  const gates = PREVIEW_CACHE_MEMBER_GATES.filter(name => value.includes(name));
  if (gates.some((name, index) => value[index] !== name)) return refused();
  if (gates.some(name => name !== "deepinfra" && !Object.hasOwn(providerSockets, PREVIEW_PROVIDER_SOCKET_KEYS[name]))) return refused();
  return Object.freeze(gates);
}
/**
 * Today's parser, unchanged in behaviour (the kit, tests and tools): the two roster forms only. The sockets-only form is
 * refused here; parsePreviewEnvironmentConfig (preview-line-up.ts, addition D14) is the parser that accepts it.
 */
export function parsePreviewProviderTestConfig(source: string | undefined): PreviewProviderTestConfig | undefined {
  if (source === undefined) return undefined;
  return readPreviewEnvironmentSource(source).config ?? refused();
}
export function validatePreviewProviderTestConfig(value: unknown): PreviewProviderTestConfig | undefined {
 if(value===undefined)return undefined;
 let source:string|undefined;try{source=JSON.stringify(value);}catch{return refused();}
 if(source===undefined)return refused();
 return parsePreviewProviderTestConfig(source);
}
/**
 * The team line: the identity user ids that may start debates on the private preview, and the
 * accounts that may buy there unless the buyer rule lets any account (previewBuyerAdmits); under
 * PREVIEW_ASKS_OPEN_TO's "everyone-with-listed-buyers" it means only the latter. Malformed refuses to boot; a value (even
 * an empty one) without the preview configuration refuses to boot, so it never silently applies to
 * the real site; missing or empty on the preview is an empty team and every ask is refused at
 * request time.
 */
export const PREVIEW_TEAM_MAX_MEMBERS = 20 as const;
const PREVIEW_TEAM_USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
export function parsePreviewTeamUserIds(source: string | undefined, previewConfigured: boolean): readonly string[] | undefined {
  if (source !== undefined && !previewConfigured) throw new TypeError("PREVIEW_TEAM_USER_IDS_WITHOUT_PREVIEW");
  if (!previewConfigured) return undefined;
  if (source === undefined || source.trim() === "") return Object.freeze([]);
  let value: unknown; try { value = JSON.parse(source); } catch { throw new TypeError("PREVIEW_TEAM_USER_IDS_INVALID"); }
  if (!Array.isArray(value) || value.length > PREVIEW_TEAM_MAX_MEMBERS
    || value.some(id => typeof id !== "string" || !PREVIEW_TEAM_USER_ID.test(id))
    || new Set(value).size !== value.length) throw new TypeError("PREVIEW_TEAM_USER_IDS_INVALID");
  return Object.freeze([...value as string[]]);
}
/** The refusal a person outside the preview's team gets, at the route (403) and in submit. */
export const PREVIEW_TEAM_ONLY = "PREVIEW_TEAM_ONLY" as const;
/** Off the preview there is no team rule; on it, only a listed identity user id may start a debate. */
export function previewTeamAdmits(
  config: PreviewProviderTestConfig | undefined, teamUserIds: readonly string[] | undefined, userId: string | undefined
): boolean {
  if (config === undefined) return true;
  return userId !== undefined && teamUserIds !== undefined && teamUserIds.includes(userId);
}
/**
 * Who may start debates on the preview when the team rule is lifted, read from PREVIEW_ASKS_OPEN_TO. Absent: the team
 * rule as above. "everyone": any signed-in account. "everyone-with-test-payments": the same, while payments are the
 * sandbox's; the two names keep the boot line truthful about which payment system strangers meet.
 * "everyone-with-listed-buyers": any signed-in account may ask too, on either payment system, and the team line stays in
 * the file with one meaning only: the accounts that may buy, beside those the Owner approves (previewBuyerAdmits,
 * previewBuyerNeedsApproval). Each name is accepted only exactly.
 */
export const PREVIEW_ASKS_OPEN_TO_VALUES = Object.freeze(["everyone", "everyone-with-test-payments", "everyone-with-listed-buyers"] as const);
export type PreviewAsksOpenTo = typeof PREVIEW_ASKS_OPEN_TO_VALUES[number];
/**
 * The API and the runner both parse the setting here, so they decide alike. Refused at boot: any other value; no preview
 * configuration (the spending gates would not be in the path); a team list beside "everyone" or
 * "everyone-with-test-payments" (one file, one meaning), and "everyone-with-listed-buyers" without one (that value has no
 * meaning without its list of buyers, and the API and runner files keep the same list, which release checks compare);
 * local mode (no room, so no per-person ceiling). Each refusal is a TypeError whose message is its code.
 */
export function parsePreviewAsksOpenTo(
  source: string | undefined, context: Readonly<{ previewConfigured: boolean; teamKeyPresent: boolean; hosted: boolean }>
): PreviewAsksOpenTo | undefined {
  if (source === undefined) return undefined;
  const value = PREVIEW_ASKS_OPEN_TO_VALUES.find((candidate) => candidate === source);
  if (value === undefined) throw new TypeError("PREVIEW_ASKS_OPEN_TO_INVALID");
  if (!context.previewConfigured) throw new TypeError("PREVIEW_ASKS_OPEN_TO_WITHOUT_PREVIEW");
  if (value === "everyone-with-listed-buyers") {
    if (!context.teamKeyPresent) throw new TypeError("PREVIEW_ASKS_OPEN_TO_LISTED_BUYERS_WITHOUT_TEAM");
  } else if (context.teamKeyPresent) throw new TypeError("PREVIEW_ASKS_OPEN_TO_WITH_TEAM");
  if (!context.hosted) throw new TypeError("PREVIEW_ASKS_OPEN_TO_NOT_HOSTED");
  return value;
}
/**
 * The team rule, or, with asks open, any signed-in account. A session without a user id is refused either way on the
 * preview; off the preview there is no rule. Runs already in the system follow the same choice through
 * PREVIEW_TEAM_RUNS_SQL or PREVIEW_ACCOUNT_RUNS_SQL.
 */
export function previewAskAdmits(
  config: PreviewProviderTestConfig | undefined, teamUserIds: readonly string[] | undefined,
  asksOpen: true | undefined, userId: string | undefined
): boolean {
  if (config === undefined) return true;
  if (asksOpen === true) return userId !== undefined;
  return previewTeamAdmits(config, teamUserIds, userId);
}
/**
 * Who may start a purchase on the preview: a checkout or a plan upgrade, the two steps that create a charge and open the
 * payment provider's page (the price requests before them stay open to every signed-in account, so anyone may read the
 * whole order page). Off the preview there is no rule. On it, any signed-in account may buy in exactly two states: real
 * payments with asks open to "everyone" (anyone may ask, so anyone may pay), and the friends' test behind the site
 * password, "everyone-with-test-payments" on NETOPIA's sandbox. Everywhere else only an account on the team line may buy:
 * with real payments and the team rule, an account that may not ask would pay and then be refused every question; under
 * "everyone-with-listed-buyers", on either payment system, buying is kept to the team and the accounts the Owner approves
 * (previewBuyerNeedsApproval); on the sandbox, the provider's public test card buys a plan's real AI allowance, so opening
 * or closing asks never opens buying to strangers. A pairing the API's boot refuses (a value on the other payment system)
 * answers the team line too. A session without a user id is refused on the preview either way.
 */
export function previewBuyerAdmits(
  config: PreviewProviderTestConfig | undefined, teamUserIds: readonly string[] | undefined,
  asksOpenTo: PreviewAsksOpenTo | undefined, livePayments: boolean, userId: string | undefined
): boolean {
  if (config === undefined) return true;
  const anyAccount = livePayments ? asksOpenTo === "everyone" : asksOpenTo === "everyone-with-test-payments";
  return anyAccount ? userId !== undefined : previewTeamAdmits(config, teamUserIds, userId);
}
/**
 * Whether the buyer rule above refused an account that the Owner's list of approved buyers (migration 0186,
 * staff.preview_buyer_listed) may still admit: only on the preview, only with asks open to everyone with buying kept to
 * listed accounts ("everyone-with-listed-buyers"), with the sandbox's payments or real ones, only for a signed-in
 * account, and only when the team line did not admit it. Everywhere else the list counts for nothing and is never read:
 * with asks closed (the team rule), under "everyone" with real payments and in the friends' test (anyone may buy in
 * both), and off the preview. Pure, like the rule.
 */
export function previewBuyerNeedsApproval(
  config: PreviewProviderTestConfig | undefined, teamUserIds: readonly string[] | undefined,
  asksOpenTo: PreviewAsksOpenTo | undefined, livePayments: boolean, userId: string | undefined
): boolean {
  return config !== undefined && asksOpenTo === "everyone-with-listed-buyers" && userId !== undefined
    && !previewBuyerAdmits(config, teamUserIds, asksOpenTo, livePayments, userId);
}
/**
 * Step 1 — THE ONE READ BEHIND THE TEAM RULE FOR RUNS ALREADY IN THE SYSTEM, shared by the
 * API's waker (`#previewTeamRuns`) and the runner's start-up gate so both apply the same rule.
 * $1 = run ids (uuid[]), $2 = team identity user ids (uuid[]). Returns the ids of the runs a
 * team member owns: the owner is the run's latest ownership event, else its `owner:` asker id
 * (core.run_waiting_v's rule); a legacy asker's run has none and is never the team's.
 */
export const PREVIEW_TEAM_RUNS_SQL = `SELECT run.run_id::text AS run_id
       FROM core.run AS run
       LEFT JOIN LATERAL (
         SELECT event.owner_ref
         FROM core.run_ownership_event AS event
         WHERE event.run_id = run.run_id
         ORDER BY event.at_seq DESC
         LIMIT 1
       ) AS latest ON true
       JOIN identity."user" AS account
         ON account.user_id = ANY($2::uuid[])
        AND (account.owner_ref = latest.owner_ref
          OR (latest.owner_ref IS NULL AND run.asker_id = 'owner:' || account.owner_ref::text))
       WHERE run.run_id = ANY($1::uuid[])` as const;
/**
 * The same read with asks open (PREVIEW_ASKS_OPEN_TO), for the same three callers. $1 = run ids (uuid[]). Returns the
 * ids of the runs ANY account owns, by the owner rule above without the team list: a legacy asker's run has no account,
 * so it is still recorded FAILED, as a session without a user id is still refused at the routes. An `owner:` asker id
 * is read as a uuid only in the exact lower-case form `'owner:' || owner_ref::text` writes, so the answer equals the
 * rule above's and the account is found through its unique owner_ref index.
 */
export const PREVIEW_ACCOUNT_RUNS_SQL = `SELECT run.run_id::text AS run_id
       FROM core.run AS run
       LEFT JOIN LATERAL (
         SELECT event.owner_ref
         FROM core.run_ownership_event AS event
         WHERE event.run_id = run.run_id
         ORDER BY event.at_seq DESC
         LIMIT 1
       ) AS latest ON true
       WHERE run.run_id = ANY($1::uuid[])
         AND EXISTS (
           SELECT 1
           FROM identity."user" AS account
           WHERE account.owner_ref = COALESCE(latest.owner_ref, CASE
             WHEN run.asker_id ~ '^owner:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             THEN substr(run.asker_id, 7)::uuid END))` as const;
export function previewPlanTierRosters<T extends Readonly<{ free: readonly string[]; premium: readonly string[] }>>(
  config: PreviewProviderTestConfig | undefined, defaults: T
): Readonly<{ free: readonly string[]; premium: readonly string[] }> {
  // Contract A §6: the preview's rosters are the configuration's (legacy form: [GLM] for both).
  // Unique ids, never [GLM, GLM]: admission maps each roster id to one panel member.
  return config === undefined ? defaults : Object.freeze({ free: config.free_model_ids, premium: config.premium_model_ids });
}
/**
 * The two provider sets a preview may run on, in register order: the sealed two-GLM pair, and the
 * reviewed multi-model set. Each declared target must equal its ref's reviewed row field for field
 * and carry no credential; every model the rosters name must have a declared target.
 */
export function assertPreviewProviderTargets(config: PreviewTargetRosters | undefined, targets: readonly ProviderDiscoveryTarget[]): void {
  if (config === undefined) return;
  assertPreviewTargetSet(targets);
  assertPreviewRostersServed(config, targets);
}
/**
 * Addition D16 (owner 2026-10-22): the target check's first half, which needs no line-up: the declared targets are one of
 * the two reviewed provider sets and each equals its ref's reviewed row field for field, with no credential. The runner
 * and the API run it once at boot; the rosters half runs per settings version.
 */
export function assertPreviewTargetSet(targets: readonly ProviderDiscoveryTarget[]): void {
  const refs = targets.map(target => target.providerRef);
  if (refs.join("\0") !== PREVIEW_GLM_PROVIDER_REFS.join("\0") && !previewRefsAreReviewedSet(refs)) refused();
  for (const target of targets) {
    const reviewed = previewModelRowForRef(target.providerRef);
    if (reviewed === undefined || target.model !== reviewed.model || target.maker !== reviewed.maker
      || target.baseUrl !== reviewed.baseUrl
      || (target.adapterKind ?? "openai-compatible-http") !== reviewed.adapterKind
      || (reviewed.defaultEffort === "default"
        ? target.thinkingParameter !== undefined || target.thinkingLevels !== undefined
        : target.thinkingParameter !== "reasoning_effort" || target.thinkingLevels?.length !== 1 || target.thinkingLevels[0] !== reviewed.defaultEffort)
      || target.inputPriceMicrosPerMillionTokens !== reviewed.inputPriceMicrosPerMillion
      || target.outputPriceMicrosPerMillionTokens !== reviewed.outputPriceMicrosPerMillion
      || target.contextWindowTokens !== reviewed.contextWindowTokens
      || target.authorizationHeader !== undefined || target.authorizationFile !== undefined) refused();
  }
}
/**
 * Addition D16, D19 (owner 2026-10-22): the target check's second half: every model the rosters name has a declared
 * target. Per settings version, since the rosters are the version's (a roster model no target serves is
 * SETTINGS_NEEDS_ENV_CHANGE:TARGET at check-version).
 */
export function assertPreviewRostersServed(config: PreviewTargetRosters, targets: readonly ProviderDiscoveryTarget[]): void {
  const served = new Set(targets.map(target => target.model));
  if ([...config.free_model_ids, ...(config.premium_model_ids ?? [])].some(model => !served.has(model))) refused();
}
/**
 * On the preview, every role the register names (answer writer and checker, storyteller and story
 * checker) must be a declared target: a role on a ref the app cannot reach would fail at claim,
 * after the debate has started. Refused at boot instead (API and runner).
 */
export function assertPreviewRoleTargets(
  config: PreviewTargetRosters | undefined, targets: readonly ProviderDiscoveryTarget[], roleRefs: readonly string[]
): void {
  if (config === undefined) return;
  const declared = new Set(targets.map(target => target.providerRef));
  if (roleRefs.length === 0 || roleRefs.some(ref => !declared.has(ref))) refused();
  assertPreviewRoleGateSockets(config, roleRefs);
}
/**
 * PR B review: a role on a model whose provider gate the config does not name (Claude Haiku with no
 * `anthropic_budget_socket`) could never be called, so every ask would be refused. Refused at boot.
 */
export function assertPreviewRoleGateSockets(config: PreviewTargetRosters, roleRefs: readonly string[]): void {
  for (const ref of roleRefs) {
    const provider = previewModelRowForRef(ref)?.provider;
    if (provider !== undefined && provider !== "deepinfra" && typeof config[PREVIEW_PROVIDER_SOCKET_KEYS[provider]] !== "string") refused();
  }
}
/**
 * The probe's controls for one reviewed target: the row's default level (spec 2026-10-12 §4.5: today's request) unless
 * that is "default" (no member), and the generation floor, never above the row's bound. Throws for a target off the
 * reviewed rows.
 */
export function previewProbeControls(target: Readonly<{ model: string }>): Readonly<{ thinkingLevel?: string; tokenCeiling: number }> {
  const reviewed = previewModelRow(target.model) ?? refused();
  return Object.freeze({ ...(reviewed.defaultEffort === "default" ? {} : { thinkingLevel: reviewed.defaultEffort }),
    tokenCeiling: Math.min(PREVIEW_GLM_GENERATION_TOKEN_FLOOR, reviewed.outputBound) });
}
/**
 * Contract A §2: on the preview only, a target's gateway never asks for more output than its
 * reviewed row allows (max_tokens is clamped to the row's bound, length retries included), so the
 * guarded fetch never meets a bound the gate refuses. Spec 2026-10-12 §4.4: and the gateway may set
 * exactly the row's reviewed menu (less "default", which sends nothing), whatever single level the
 * server's target file declares, so the owner's table needs no target-file change. Spread AFTER
 * providerTargetGatewayControls, so this menu replaces the target file's. Off the preview nothing is added.
 */
export function previewTargetGatewayControls(
  config: PreviewGateSettings | undefined, target: Readonly<{ model: string }>
): Readonly<{ maxOutputTokens?: number; cacheFirstUserTurn?: true; promptCache?: PreviewPromptCacheForm;
  thinking?: Readonly<{ parameter: "reasoning_effort"; levels: readonly string[] }> }> {
  if (config === undefined) return Object.freeze({});
  const reviewed = previewModelRow(target.model) ?? refused();
  const levels = reviewed.efforts.filter(word => word !== "default");
  return Object.freeze({ maxOutputTokens: reviewed.outputBound,
    ...(reviewed.provider === "anthropic" ? { cacheFirstUserTurn: true as const } : {}),
    // A row's prompt-cache switch, only once the setting says its gate takes the members: until then, today's body.
    ...(reviewed.promptCache !== undefined && previewGateTakesCacheMembers(config, reviewed.provider) ? { promptCache: reviewed.promptCache } : {}),
    ...(levels.length === 0 ? {} : { thinking: Object.freeze({ parameter: "reasoning_effort" as const, levels: Object.freeze([...levels]) }) }) });
}
/**
 * The preview's token floor and deadline on a call bound. Preview retry fix, option B (spec 2026-10-11
 * §1.1, owner ruling R1): `maxAttempts` is kept, because it is the step's sealed LIFETIME allowance the
 * counting gateway reads against the ledger. Lowering it to 1 made the one resend after an unbilled
 * refusal, and the runner's own final retry after a cooldown, meet a spent step (CALL_BUDGET_EXHAUSTED);
 * the preview's one POST per call is `maxAttemptsThisCall` (withPreviewProviderCallPolicy) instead.
 */
export function previewCallBound(bound: CallBound, config: PreviewGateSettings | undefined): CallBound {
  return config === undefined ? bound : Object.freeze({ maxAttempts: bound.maxAttempts, tokenCeiling: Math.max(bound.tokenCeiling, PREVIEW_GLM_GENERATION_TOKEN_FLOOR), deadlineMs: PREVIEW_GLM_DEADLINE_MS });
}
/**
 * The preview's floor and deadline on every bound a debate's calls run under: the judge's, the answer writer's and the
 * answer checker's. The judge's is the only member of `bounds` a debate reads.
 */
export function previewRunnerPolicy<T extends { bounds: Readonly<{ JUDGE: CallBound }>; synthesisRolePolicy: { synthesizerBound: CallBound; evaluatorBound: CallBound } }>(policy: T, config: PreviewGateSettings | undefined): T {
  if (config === undefined) return policy;
  return { ...policy, bounds: { JUDGE: previewCallBound(policy.bounds.JUDGE, config) }, synthesisRolePolicy: { ...policy.synthesisRolePolicy, synthesizerBound: previewCallBound(policy.synthesisRolePolicy.synthesizerBound, config), evaluatorBound: previewCallBound(policy.synthesisRolePolicy.evaluatorBound, config) } };
}
/**
 * A story call site on the story lane, by its own role: the storyteller (SYNTHESIZER) or the story checker (EVALUATOR). The key is
 * read by the kernel's one reader of the story's keys, so a backup story checker is a story checker here too.
 */
function previewStorySite(request: ProviderCallRequest, site: "STORYTELLER" | "CHECKER"): boolean {
  return request.lane === "story" && (site === "STORYTELLER"
    ? request.role === "SYNTHESIZER" && lengthCallStepOf(request.callSiteKey, request.lane) === "story_writer"
    : request.role === "EVALUATOR" && lengthCallStepOf(request.callSiteKey, request.lane) === "story_checker");
}
/** Task 4 review fix 1: why a final writer was sent as a STANDARD call (withPreviewProviderCallPolicy's notice). */
export type PreviewFinalWriterTierUnread = Readonly<{ gate: string; reason: "NOT_OFFERED" | "READ_FAILED" }>;
/** Each notice hook's (gate, reason) pairs already told: one line per gate and reason for each hook function. */
const FINAL_WRITER_TIER_UNREAD_TOLD = new WeakMap<(event: PreviewFinalWriterTierUnread) => void, Set<string>>();
/**
 * Task 4 review fix 1: the one warn line the runner and the practice log for that notice: the event name, the gate and
 * the reason. Codes only: no reply text, no key, no model output.
 */
export function previewFinalWriterTierUnreadLine(event: PreviewFinalWriterTierUnread): string {
  return JSON.stringify({ kind: "DEBATEAI_PREVIEW_CALL_TIER", event: "PREVIEW_FINAL_WRITER_TIER_UNREAD", gate: event.gate,
    reason: event.reason });
}
/**
 * Length guidance L26/L29: the tier of a preview call: FINAL_WRITER for the answer writer and checker (served lane,
 * SYNTHESIZER / EVALUATOR) and the storyteller and story checker (story lane, the same roles); STANDARD for everything
 * else, LG-A's structure-repair calls included.
 */
export function previewCallTierOf(request: Readonly<{ callSiteKey: string; lane: string; role: string }>): PreviewCallTier {
  // V4 start step, Task 2: the four roles are read in one place, the shared final-writer rule's.
  return previewFinalWriterRoleOf(request) === null ? "STANDARD" : "FINAL_WRITER";
}
/**
 * Story v4 (engine redesign R1d, absorbing LG-D; spec 2026-10-15 §7.4): the story contracts whose native requests keep
 * the one safe repair try: v3, and v4 for an engine-2 debate. An id missing here silently turns that try off.
 * A path run's storyteller asks version 7 and its check version 6 (packages/story path-final.ts); the versions earlier releases
 * asked are no longer asked and are off the list.
 */
export const PREVIEW_STORY_REPAIR_CONTRACT_IDS = Object.freeze(
  ["story.storyteller.v3", "story.checker.v3", "story.storyteller.v4", "story.checker.v4",
    // The first debate's story (path-final.ts: the storyteller's version 7 and the check's version 6), the two a path run asks.
    "story.paths.v7", "story.paths-check.v6"] as const);
/** Each story site's contract families: a contract keeps the try only on its own site (a path story's two included). */
const PREVIEW_STORY_SITE_CONTRACT_PREFIXES = Object.freeze({
  STORYTELLER: Object.freeze(["story.storyteller.", "story.paths.v"]),
  CHECKER: Object.freeze(["story.checker.", "story.paths-check.v"])
} as const);
/**
 * Only the current native storyteller and story checker requests may keep one safe locator repair (story format
 * robustness, 2026-10-12: the checker too, so one format slip no longer costs the story its check). The current
 * checker is v3 since 2026-10-13 (the objection's limit raised to 4000 characters); v4 joins both under engine 2.
 * Each id is accepted only on its own site: a checker contract on the storyteller's site keeps one attempt.
 */
function previewStoryRepairAllowed(request: ProviderCallRequest): boolean {
  const site = previewStorySite(request, "STORYTELLER") ? "STORYTELLER" : previewStorySite(request, "CHECKER") ? "CHECKER" : null;
  if (site === null || !Number.isInteger(request.bound.maxAttempts) || request.bound.maxAttempts < 2
    || typeof request.classifyContent !== "function" || typeof request.buildRepairPacket !== "function") return false;
  try {
    const contractId = assertFramedPrompt(request.packet).contractId;
    return (PREVIEW_STORY_REPAIR_CONTRACT_IDS as readonly string[]).includes(contractId)
      && PREVIEW_STORY_SITE_CONTRACT_PREFIXES[site].some((prefix) => contractId.startsWith(prefix));
  } catch { return false; }
}
/**
 * All-steps format robustness (2026-10-12): every other structured step gets the story's one repair try on the preview.
 * A debate step on the served lane (the author legs incl. critic and cross-root, panel and review: JUDGE; the answer
 * writer: SYNTHESIZER; the answer checker: EVALUATOR) whose request carries its own content check and repair packet, with
 * a framed prompt and a sealed lifetime bound of at least two, may send a second POST in the same call, and only after
 * its reply was refused by that check (`retryOnlyAfterContentRejection`): the repair packet names the issues, exactly as
 * hosted and local repair within the sealed bound. The counting gateway still reads the step's allowance per maker off
 * the ledger (attemptScope "actor"), so the repair is billed and counted like any attempt and the sealed bound of three
 * leaves the runner's final retry its room. A transport failure still ends the call after one POST, and an unbilled
 * refusal still gets the one 60-second resend.
 *
 * Patch follow-up (owner design, 2026-10-12): that second POST is the SHORT follow-up whenever the refused reply decoded
 * to an object refused at named members (the gateway decides; `planPatchFollowUp`), and a call whose second POST was a
 * patch may send a third, the full re-ask, still within the sealed bound the counting gateway hands down as what is
 * left (`remaining`), so it never meets a spent step. The story's sealed bound of two leaves the patch only.
 * LG-A (L33) then capped every ROUTED call (every structured step on the preview) at 2 POSTs, so the full re-ask never
 * ran; R22 (owner ruling 2026-10-29) gives it back to the judge calls only (`previewJudgeCall`, `fullReAskAfterPatch`).
 */
function previewFormatRepairAllowed(request: ProviderCallRequest): boolean {
  if (request.lane !== "served" || (request.role !== "JUDGE" && request.role !== "SYNTHESIZER" && request.role !== "EVALUATOR")) return false;
  return previewRepairTryCarried(request);
}
/**
 * The report family (@debateai/kernel `reportFamilyCallOf`: the final report's, a public report's and the main-answer update's
 * writers and checks, a dig's and a climb's rewrite, the contribution check; a backup checker's key as its first checker's) gets
 * the same one repair try on the preview: a writer's call (SYNTHESIZER) or a check's (EVALUATOR), each only at a site of its own
 * role, with the same conditions as a debate step's. So a reply its own check refused goes on to the engine's repair order instead
 * of ending the call: for a broken form, code's salvage, then the same AI asked again, then the cheap word-for-word copy of a reply
 * still broken (withStructureRepair); the short follow-up to the same AI for a readable reply refused at named members; the retry
 * with more room for a reply cut off at its limit. A
 * transport failure still ends the call after one POST, and an unbilled refusal still gets its one 60-second resend.
 */
function previewReportFamilyRepairAllowed(request: ProviderCallRequest): boolean {
  const call = reportFamilyCallOf(request.callSiteKey, request.lane);
  if (call === null || request.role !== (call.site === "WRITER" ? "SYNTHESIZER" : "EVALUATOR")) return false;
  return previewRepairTryCarried(request);
}
/** A request that can carry the repair try: its own check and repair packet, a sealed lifetime bound of at least two, a framed prompt. */
function previewRepairTryCarried(request: ProviderCallRequest): boolean {
  if (!Number.isInteger(request.bound.maxAttempts) || request.bound.maxAttempts < 2
    || typeof request.classifyContent !== "function" || typeof request.buildRepairPacket !== "function") return false;
  try { assertFramedPrompt(request.packet); return true; }
  catch { return false; }
}
/**
 * R22 (owner ruling 2026-10-29, "Allow 3 sends"): the judge calls, whose format repair may end with the owner's one full
 * re-ask (`ProviderCallRequest.fullReAskAfterPatch`): the calls of the judge contract — every author leg (the roots,
 * support/attack, cross-exchange), the panel judges, the reviews, and engine 2's comparing judges and investigators — read
 * off the call-site key (`debateRoleFromCallSiteKey`). The answer writer and checker, the map steps (JUDGE-role calls
 * that are not judge calls) and the story keep the patch alone.
 */
const PREVIEW_JUDGE_CALL_ROLES: ReadonlySet<string> = new Set(["POSITION", "SUPPORT_ATTACK", "CROSS_EXCHANGE", "JUDGE", "REVIEWER"]);
function previewJudgeCall(request: ProviderCallRequest): boolean {
  const role = debateRoleFromCallSiteKey(request.callSiteKey);
  return role !== null && PREVIEW_JUDGE_CALL_ROLES.has(role);
}
/**
 * Story format robustness (2026-10-12), finding 1: the storyteller thinks before it writes, and on every reviewed row
 * that thinking counts toward max_tokens (DeepInfra reports it as reasoning tokens inside the completion; Anthropic
 * counts thinking as output). DeepSeek spent 11,317 of the sealed 12,000 thinking and its story was cut off. On the
 * preview only, the storyteller's call asks for its row's story allowance (PreviewModelRow.storytellerTokenCeiling).
 * LG-B (L26, owner answer 7): when its gate offers the final-writer tier, a fast row (DeepSeek, Claude Haiku) asks its
 * own maximum (`finalWriterOutputBound`) and a slow row (MiMo, Qwen, GLM) 16,384, as the slow row's other three final
 * writers do since the final review (2026-10-16, Important 3), and the gate reserves a fast row's at the final-writer
 * bound (Task 5); when the gate does not, the call is STANDARD and asks this allowance held to the row's
 * `outputBound`, reserved at that bound as today. A length retry still asks twice the allowance, held by the gateway to
 * the call's cap (previewStorytellerOutputCap on a final writer, `outputBound` otherwise). The sealed register row is
 * untouched; every other call keeps previewCallBound.
 */
export function previewStorytellerTokenCeiling(reviewed: Readonly<{ storytellerTokenCeiling: number }>): number {
  return reviewed.storytellerTokenCeiling;
}
/**
 * Story wording (practice debate 2, 2026-10-12): the least max_tokens the preview's story checker asks for on its row
 * (PreviewModelRow.storyCheckerTokenCeiling: the generation floor, 16,384 on MiMo, whose thinking otherwise ran out
 * and spilled into its answer). The checker asks for the larger of this and previewCallBound's ceiling, never less.
 */
export function previewStoryCheckerTokenCeiling(reviewed: Readonly<{ storyCheckerTokenCeiling: number }>): number {
  return reviewed.storyCheckerTokenCeiling;
}
/**
 * Owner ruling 5 (2026-10-10): how long the preview waits before its one retry of a call the gate
 * proved was never billed (PROVIDER_NOT_REACHED, PROVIDER_REFUSED_UNBILLED, and by owner ruling R4 of
 * 2026-10-11 its own CONCURRENCY_LIMIT_REACHED).
 */
const PREVIEW_UNBILLED_RETRY_COOLDOWN_MS = 60_000;
/**
 * Spec 2026-10-11 busy model §2: the same one wait before the probe's one resend (provider-probe.ts),
 * so a probe and a debate call wait the same 60 seconds. `sleep` is injectable for tests.
 */
export function waitBeforePreviewUnbilledResend(
  sleep: (milliseconds: number) => Promise<void> = (milliseconds) => new Promise<void>((resolve) => { setTimeout(resolve, milliseconds); })
): Promise<void> {
  return sleep(PREVIEW_UNBILLED_RETRY_COOLDOWN_MS);
}
/**
 * A gate refusal for a call that provably cost nothing: the vendor was never reached, refused unbilled,
 * or the gate itself had too many calls in flight. A ProviderUnbilledRefusal, so the gateway records the
 * attempt as REFUSED and no attempt count includes it (spec 2026-10-11 §1.2 (d)).
 */
export class PreviewUnbilledRefusal extends ProviderUnbilledRefusal {
  constructor(message = "Private preview call was not billed and did not reach an answer") { super(message); }
}
/**
 * Run resilience, review amendment R-d (orchestrator, 2026-10-12): the unbilled refusal that says the MODEL is
 * busy — the VENDOR refused the call and the gate proved it unbilled (PROVIDER_REFUSED_UNBILLED: a vendor 429/529,
 * hold released), or, since gate v4, the gate refused it because that one model is cooling off after such refusals
 * (MODEL_COOLING, `PreviewModelCooling` below). The gate's other unbilled refusals stay plain
 * `PreviewUnbilledRefusal`s: its slots were full (CONCURRENCY_LIMIT_REACHED), the vendor was never reached
 * (PROVIDER_NOT_REACHED), or the vendor answered with an error that bills nothing but is not "busy"
 * (PROVIDER_ERROR_UNBILLED, review 2026-10-12: Anthropic's 400/404/413/500, which a resend of the same request would
 * meet again; these last two are `PreviewGateUnsent` since parallel calls §3.4); they are still REFUSED rows with the one 60-second resend, but they say nothing about the model being
 * busy, so they never make it sit out (`providerCallEndedVendorRefusedUnbilled`, read by the runner's sit-out book).
 */
export class PreviewVendorRefusedUnbilled extends PreviewUnbilledRefusal {
  constructor(message = "Private preview vendor refused the call unbilled") { super(message); }
}
/**
 * Parallel calls (spec 2026-10-12-parallel-calls-design.md §3.4, owner ruling O8): the gate proved the call unbilled
 * because it could not reach the vendor (PROVIDER_NOT_REACHED) or the vendor answered an unbilled error
 * (PROVIDER_ERROR_UNBILLED). Still a plain unbilled refusal for every reader (a REFUSED row, the one 60-second resend)
 * and never "the model is busy", so it never makes a model sit out; named so a later step can let only one call through
 * that gate until one settles with an answer. CONCURRENCY_LIMIT_REACHED (the gate's own slots) is NOT one.
 */
export class PreviewGateUnsent extends PreviewUnbilledRefusal {}
/** True for PreviewGateUnsent itself or a PROVIDER_CALL_FAILED whose cause is one. */
export function providerCallGateUnsent(error: unknown): boolean {
  return error instanceof PreviewGateUnsent || (error instanceof TypedDomainError && error.code === "PROVIDER_CALL_FAILED"
    && (error as { cause?: unknown }).cause instanceof PreviewGateUnsent);
}
/** The longest cool-off the gate ever names (preview_budget_authority.py COOL_OFF_MAX_SECONDS: 60 s doubling to 600 s). */
const PREVIEW_MODEL_COOLING_MAX_SECONDS = 600;
/**
 * Gate v4 (2026-10-12): MODEL_COOLING. After two or more vendor-unbilled refusals in a row for ONE model, the gate
 * lets that model cool off (60 seconds, doubling up to 600) and refuses its calls before reserving anything and
 * without contacting the vendor; after the wait one trial call goes through, and an answer clears it. Other models
 * are not affected. For the app this is the model being busy, exactly like the vendor's own unbilled refusal: a
 * REFUSED row, the one 60-second resend (which lands about when the first wait ends, so it is often the trial), and
 * the model sits out the rest of the run. Never a money stop. `retryAfterSeconds` is the gate's wait in whole
 * seconds, kept only when it is a whole number from 1 to 600; it is informational (nothing waits on it).
 */
export class PreviewModelCooling extends PreviewVendorRefusedUnbilled {
  readonly retryAfterSeconds: number | undefined;
  constructor(retryAfterSeconds?: unknown) {
    super("Private preview gate is letting this model cool off after it was busy");
    this.retryAfterSeconds = Number.isSafeInteger(retryAfterSeconds) && Number(retryAfterSeconds) >= 1
      && Number(retryAfterSeconds) <= PREVIEW_MODEL_COOLING_MAX_SECONDS ? Number(retryAfterSeconds) : undefined;
  }
}
/**
 * Side-by-side spec §9 (decision D6): MODEL_NOT_ALLOWED or RESERVATION_MISMATCH. During an upload two releases share
 * one gate, and the gate's GO may no longer serve a model (its row is gone) or a price (this release reserved another
 * amount) that this release's debate still asks for. The gate refuses before reserving or sending anything. For the
 * app this is that one model sitting out the rest of the run, like a busy model: a REFUSED row, then the sit-out book
 * (apps/runner/src/run-sit-out.ts) drops it, but at once (R5, final review): the call policy sends no 60-second resend,
 * as the GO will not serve it again within the minute. Never a money stop. (The claim-time probe's own one resend,
 * provider-probe.ts, still reads the gate's unbilled refusals alike.)
 *
 * COMPANY_NOT_ON_REGISTER is the app's own refusal, made before the gate is asked anything: the public Provider Register must list a
 * model's company, confirmed, before it is asked (register-companies.ts). The debate goes on without that model in the same way, and
 * no gate counts anything.
 */
export class PreviewModelNotServed extends PreviewVendorRefusedUnbilled {
  /** The gate's own word for it, or the app's, so a journal or the practice can tell it from the vendor's busy refusal. */
  readonly gateCode: PreviewNotServedRefusal | "COMPANY_NOT_ON_REGISTER";
  constructor(gateCode: PreviewNotServedRefusal | "COMPANY_NOT_ON_REGISTER") {
    super(gateCode === "COMPANY_NOT_ON_REGISTER" ? "The Provider Register does not list this model's company"
      : "Private preview gate does not serve this model or this price");
    this.gateCode = gateCode;
  }
}
export type PreviewNotServedRefusal = "MODEL_NOT_ALLOWED" | "RESERVATION_MISMATCH";
/**
 * R-d: a call that ENDED in the vendor's gate-proven unbilled refusal — the gateway's PROVIDER_CALL_FAILED whose last
 * attempt (on the preview, the one 60-second resend) was a `PreviewVendorRefusedUnbilled`. A bare refusal is not a
 * call's end (the gateway records and wraps every one), so it is false; so is a call that ended in the gate's own
 * refusal, even after a vendor refusal before it.
 */
export function providerCallEndedVendorRefusedUnbilled(error: unknown): boolean {
  return error instanceof TypedDomainError && error.code === "PROVIDER_CALL_FAILED"
    && (error as { cause?: unknown }).cause instanceof PreviewVendorRefusedUnbilled;
}
/** The refusal itself, or the gateway's PROVIDER_CALL_FAILED wrapping it as its cause. */
function previewRefusalOf<T>(error: unknown, kind: abstract new (...args: never[]) => T): T | undefined {
  if (error instanceof kind) return error;
  const cause = typeof error === "object" && error !== null ? (error as { cause?: unknown }).cause : undefined;
  return cause instanceof kind ? cause : undefined;
}
function previewCallWasUnbilled(error: unknown): boolean {
  return previewRefusalOf(error, PreviewUnbilledRefusal) !== undefined;
}
/** The model is busy: the vendor's own unbilled refusal, or the gate's cool-off for it (MODEL_COOLING). */
function previewCallWasVendorBusy(error: unknown): boolean {
  return previewRefusalOf(error, PreviewVendorRefusedUnbilled) !== undefined;
}
/** The gate's named wait, when the busy refusal was its cool-off and it named one. */
function retryAfterOf(error: unknown): number | undefined {
  return previewRefusalOf(error, PreviewModelCooling)?.retryAfterSeconds;
}
/**
 * Length guidance L14/L25 (spec 2026-10-15 §3.3, INTERFACE §3.3): what a call's length retry needs to know: the room its
 * answer may take and the level one below the call's own on its row. The room is the request's own guided words
 * (`guidedWords`, set by the runner from the run's frozen numbers, LG-C) x the start values' runaway factor and tokens per
 * word (owner Q-C5: 4 and 3); a call that names none keeps the start words at Standard. The storyteller keeps its own sum
 * (LG-D). A map call's room is its reply's ceiling (`replyWordsCeiling`), never its one-item guided words; a map call with no
 * ceiling keeps the start sum (pre-flight PF-C5.11). A report family call (@debateai/kernel `reportFamilyCallOf`), which has no
 * length step, is sized as the step it names (`sizedAs`: the answer writer, the storyteller, or a checker), so a check cut off
 * after thinking ate its room is sent again one level lower. Undefined for a call with no step (health checks) and for LG-A's
 * structure-repair call.
 */
export function previewLengthRetryOf(request: Readonly<{ callSiteKey: string; lane: string; guidedWords?: number; replyWordsCeiling?: number }>,
  reviewed: PreviewModelRow, effort: PreviewEffort): Readonly<{ answerRoomTokens: number; lowerThinkingLevel: string | null }> | undefined {
  const step = lengthCallStepOf(request.callSiteKey, request.lane) ?? reportFamilyCallOf(request.callSiteKey, request.lane)?.sizedAs ?? null;
  if (step === null || step === "structure_repair") return undefined;
  const start = LENGTH_GUIDANCE_START;
  const words = step === "story_writer" ? null
    : step === "map" ? request.replyWordsCeiling ?? lengthStartWordsOf(step)
      : request.guidedWords ?? lengthStartWordsOf(step);
  const room = words === null
    ? storytellerAnswerRoomTokens(storyShortWordsSum(start.story), start.storyLongReferenceWords, start.tokensPerWord)
    : answerRoomTokens(words, start.runawayMultiplier, start.tokensPerWord);
  const below = previewThinkingLevelBelow(reviewed, effort);
  return Object.freeze({ answerRoomTokens: room, lowerThinkingLevel: below === null ? null : previewThinkingLevelOnRequest(below) });
}
/**
 * The preview's per-call policy for ONE target. Spec 2026-10-12 §4.4: the owner's `thinking_levels` table
 * picks each call's level by its step (previewThinkingLevelFor), and every POST of the call, its follow-ups to the
 * same AI included, runs at that level; the AI's `slip_fix` level is the copy call's only. With no table every call
 * is today's: an effort row at its default ("high"), a row without a default level (MiMo, Qwen) sends none. The
 * caller never picks: a request asking for another level, or carrying its own repair level, is refused before
 * anything is sent (PROVIDER_THINKING_LEVEL_UNSUPPORTED).
 *
 * Preview retry fix, option B (spec 2026-10-11 §1.1, owner ruling R1): the request's lifetime bound
 * passes through (token floor and deadline applied, `maxAttempts` kept; the storyteller's token ceiling is
 * its row's bound), and each call may send ONE POST (`maxAttemptsThisCall`; the storyteller's and the story
 * checker's repair calls two; every other structured step's two, the second only to repair a refused reply:
 * `previewFormatRepairAllowed`, all-steps format robustness, 2026-10-12, and the report family's,
 * `previewReportFamilyRepairAllowed`). The counting gateway behind this
 * wrapper reads the step's allowance off the ledger, where an unbilled refusal is a REFUSED row it
 * does not count.
 *
 * Owner ruling 5: a call the gate proves was never billed is sent ONCE more after
 * PREVIEW_UNBILLED_RETRY_COOLDOWN_MS. Only those refusals (R4: the gate's own concurrency refusal too);
 * never a second retry; never on the storyteller or the story checker, whose two attempts already include
 * one after any failure. The start-of-debate estimate counts this retry. The runner's own cooldown and final retry
 * still follow a failure this wrapper passes up. A call marked `singleSend` gets no such second send, the storyteller's and the story
 * checker's included, waits for no busy model and is no model's probe: whoever made it asks somebody else at once. A call marked
 * `undeliveredOnce` only loses the resend after a refusal the gate proved unsent.
 *
 * Parallel calls §3.3 (owner ruling O4): `options.busy`, one coordinator shared by every call of the runner, makes
 * exactly ONE call of a busy model (the first refused one) the probe: it waits (60 s, or the gate's longer cool-off)
 * and resends once; the model's other refused calls wait for its outcome and then resend once (answered, or any other
 * outcome) or end with their own refusal (busy again), and its calls not yet sent wait before their first send. The
 * default `NO_BUSY_COORDINATION` makes every refused call its own probe: today's behaviour, unchanged.
 *
 * Parallel calls §3.4 (owner ruling O8): `options.onGateUnsent` is told of the row's gate on the FIRST refusal the gate
 * proved unsent (`PreviewGateUnsent`: PROVIDER_NOT_REACHED, PROVIDER_ERROR_UNBILLED), BEFORE the 60-second resend wait,
 * so the runner's scheduler lets one call in flight through that gate during that minute (main.ts wires it to
 * `markGateUnhealthy`; the lane still marks it again when a call finally fails). A hook that throws changes nothing.
 *
 * Addition D17 (owner 2026-10-22): `options.thinkingLevelsOf`, when given, is the table each call runs at, asked once per
 * call with the call's own `runId` (the run's stamped settings version's table; null = no debate): it replaces
 * `config.thinking_levels` for the step level (and for the copy call's `slip_fix`). A resolver that throws ends the call before anything is
 * sent. Absent, the config's own table, as today. `config` needs only the gate part plus that optional table.
 */
export function withPreviewProviderCallPolicy(
  gateway: ProviderGateway, config: PreviewGateSettings & Readonly<{ thinking_levels?: PreviewThinkingLevels }>, target: Readonly<{ model: string }>,
  options: Readonly<{
    sleep?: (milliseconds: number) => Promise<void>;
    busy?: PreviewBusyCoordinator;
    onGateUnsent?: (gate: PreviewProviderName) => void;
    /**
     * Pre-flight PF-B2.3 (controller ruling, 2026-10-16): each gate's read-only `/remaining`, by gate. A final writer's
     * call asks its row's gate once and gets the final-writer tier only when the answer names its final-writer slots
     * (previewGateOffersFinalWriterTier). Absent, or a read that fails: today's STANDARD call, byte for byte.
     */
    gateRemaining?: Readonly<Partial<Record<PreviewProviderName, () => Promise<PreviewGateRemaining>>>>;
    /**
     * Task 4 review fix 1 (controller ruling, 2026-10-16): told, content-free, when a final writer falls back to STANDARD
     * because its gate's answer names no final-writer slots (NOT_OFFERED) or no answer could be read (READ_FAILED: no
     * reader, or the read failed). Called at most once per gate and reason for one hook function (the composer passes one
     * function to every target's policy, so: once per process). Never for a debate step, never when the tier is
     * offered. A hook that throws changes nothing.
     */
    onFinalWriterTierUnread?: (event: PreviewFinalWriterTierUnread) => void;
    /**
     * Addition D17 (owner 2026-10-22): the thinking table of the call's run (its stamped settings version), by
     * `request.runId`; undefined = no table (every row's default). Synchronous and closure-captured (no
     * AsyncLocalStorage: the scheduler's pump starts one debate's call inside another's context).
     */
    thinkingLevelsOf?: (runId: string | null) => PreviewThinkingLevels | undefined;
    /**
     * V4 start step, Task 3 (spec 2026-11-03 §5): the final-writer terms of the call's run, by `request.runId`: a v2
     * run's plan, so its four final writers ask the shared rule (previewFinalWriterAsk) on every attempt; undefined =
     * R22's asks, byte for byte. Asked once per final-writer call, never for another call; a resolver that throws ends
     * the call before anything is sent. Synchronous and closure-captured, as `thinkingLevelsOf`.
     */
    finalWriterTermsOf?: (runId: string | null) => Readonly<{ plan: PreviewFinalWriterPlan }> | undefined;
  }> = {}
): ProviderGateway {
  const reviewed = previewModelRow(target.model) ?? refused();
  const sleep = options.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => { setTimeout(resolve, milliseconds); }));
  const busy = options.busy ?? NO_BUSY_COORDINATION;
  const gateRemaining = options.gateRemaining?.[reviewed.provider];
  const tierUnread = (reason: PreviewFinalWriterTierUnread["reason"]): undefined => {
    const hook = options.onFinalWriterTierUnread;
    if (hook === undefined) return undefined;
    const told = FINAL_WRITER_TIER_UNREAD_TOLD.get(hook) ?? new Set<string>();
    FINAL_WRITER_TIER_UNREAD_TOLD.set(hook, told);
    const key = `${reviewed.provider}:${reason}`;
    if (told.has(key)) return undefined;
    told.add(key);
    try { hook(Object.freeze({ gate: reviewed.provider, reason })); } catch { /* the hook never changes the call */ }
    return undefined;
  };
  return Object.freeze({ call(request: ProviderCallRequest) {
    // A row with no effort switch runs at the vendor default, so "DEFAULT_ONLY" asks for exactly that.
    const asksNoLevel = request.thinkingLevel === undefined
      || (reviewed.defaultEffort === "default" && request.thinkingLevel === THINKING_LEVEL_DEFAULT_ONLY);
    if (!asksNoLevel && (reviewed.defaultEffort === "default" || request.thinkingLevel !== config.requested_thinking_level)) {
      throw new TypedDomainError("PROVIDER_THINKING_LEVEL_UNSUPPORTED", reviewed.defaultEffort === "default"
        ? "The private preview connection for this model has no thinking level"
        : "The private preview chooses this model's thinking level itself");
    }
    // A follow-up's level is the call's own, never one the caller names: such a request is refused.
    if (request.repairThinkingLevel !== undefined) {
      throw new TypedDomainError("PROVIDER_THINKING_LEVEL_UNSUPPORTED", "The private preview chooses this model's thinking level itself");
    }
    // Length guidance L25: the lower level is the policy's alone, never the caller's.
    if (request.lengthRetry !== undefined) {
      throw new TypedDomainError("PROVIDER_THINKING_LEVEL_UNSUPPORTED", "The private preview chooses this model's thinking level itself");
    }
    // Length guidance L29: the per-call caps are the policy's alone (the final writers), never the caller's.
    if (request.packetByteCap !== undefined || request.outputTokenCap !== undefined) {
      throw new TypedDomainError("PREVIEW_CALL_TIER_INVALID", "The private preview sets a call's size caps itself");
    }
    // R22: the judge call's third send is the policy's alone (`previewJudgeCall`), never the caller's.
    if (request.fullReAskAfterPatch !== undefined) {
      throw new TypedDomainError("PREVIEW_CALL_TIER_INVALID", "The private preview sets a call's sends itself");
    }
    const preview = previewCallBound(request.bound, config);
    // Length guidance L26/L29 (owner answer 7): the four final writers ask each model's own maximum and may send 1 MiB; on
    // a slow row all four keep the storyteller's 16,384 and its retry today's clamp (final review, Important 3, below).
    // Every other call keeps today's bound and caps.
    // Pre-flight PF-B2.3 (controller ruling, 2026-10-16): a final writer gets that room only when its gate's `/remaining`
    // names the final-writer slots, asked once per call (the unbilled resend below reuses the answer); otherwise, and when
    // the read fails, it is today's STANDARD call, byte for byte, so an app that reaches a gate older than LG-B never sends
    // it a body it refuses. LG-A's structure-repair calls are STANDARD (previewCallTierOf; Task 4's known limit).
    const storyteller = previewStorySite(request, "STORYTELLER");
    const standardBound = storyteller
      ? Object.freeze({ ...preview, tokenCeiling: Math.min(previewStorytellerTokenCeiling(reviewed), reviewed.outputBound) })
      : previewStorySite(request, "CHECKER")
        ? Object.freeze({ ...preview, tokenCeiling: Math.max(preview.tokenCeiling, previewStoryCheckerTokenCeiling(reviewed)) })
        : preview;
    // Final review (2026-10-16, Important 3, provisional owner ruling): owner answer 7's slow-row rule covers EVERY final
    // writer. On a slow row (deviation 8: its storyteller allowance is at most its `outputBound`: GLM, MiMo, Qwen) the
    // answer writer, answer checker and story checker ask the slow storyteller's 16,384 first (never less than today's
    // bound) and their length retry is held to `outputBound` (previewStorytellerOutputCap), exactly as the slow
    // storyteller; a fast row (DeepSeek, Claude Haiku) asks its own maximum. The 1 MiB body room stays for all four.
    const slowRow = reviewed.storytellerTokenCeiling <= reviewed.outputBound;
    // V4 start step, Task 3: a v2 run's final writer asks the shared rule instead: the F3 cap of its role and plan as a
    // ceiling (never the request's guided bound above it), the length retry held to the same cap, and the 1 MiB body
    // room only for a FINAL_WRITER ask the gate offers; otherwise a STANDARD call at the row's own bound, told once as
    // today. A STANDARD ask never reads the gate.
    const role = previewFinalWriterRoleOf(request);
    const terms = role === null || options.finalWriterTermsOf === undefined ? undefined : options.finalWriterTermsOf(request.runId);
    const v2Ask = role === null || terms === undefined ? undefined : previewFinalWriterAsk(reviewed, role, 1, terms.plan);
    const v2Sized = (tokens: number, caps: Readonly<{ packetByteCap?: number }> = {}) =>
      Object.freeze({ bound: Object.freeze({ ...preview, tokenCeiling: tokens }), caps: Object.freeze({ ...caps, outputTokenCap: tokens }) });
    const standard = v2Ask === undefined
      ? Object.freeze({ bound: standardBound, caps: Object.freeze({}) })
      : v2Sized(v2Ask.tier === "FINAL_WRITER" ? reviewed.outputBound : v2Ask.maxTokens);
    const finalWriter = v2Ask !== undefined
      ? v2Ask.tier === "FINAL_WRITER"
        ? v2Sized(v2Ask.maxTokens, { packetByteCap: PREVIEW_CALL_TIER_LIMITS.FINAL_WRITER.requestBodyMaxBytes })
        : undefined
      : previewCallTierOf(request) === "FINAL_WRITER" ? Object.freeze({
      bound: storyteller
        ? Object.freeze({ ...preview, tokenCeiling: previewStorytellerTokenCeiling(reviewed) })
        : Object.freeze({ ...preview, tokenCeiling: Math.max(preview.tokenCeiling,
          slowRow ? previewStorytellerTokenCeiling(reviewed) : reviewed.finalWriterOutputBound) }),
      caps: Object.freeze({ packetByteCap: PREVIEW_CALL_TIER_LIMITS.FINAL_WRITER.requestBodyMaxBytes,
        outputTokenCap: previewStorytellerOutputCap(reviewed) })
    }) : undefined;
    let tierDecision: Promise<typeof finalWriter> | undefined;
    const finalWriterCall = (): Promise<typeof finalWriter> => tierDecision ??= finalWriter === undefined
      ? Promise.resolve(undefined)
      : gateRemaining === undefined
        ? Promise.resolve(tierUnread("READ_FAILED"))
        : gateRemaining().then((remaining) => previewGateOffersFinalWriterTier(remaining) ? finalWriter : tierUnread("NOT_OFFERED"),
          () => tierUnread("READ_FAILED"));
    const storyRepair = previewStoryRepairAllowed(request);
    const formatRepair = !storyRepair && (previewFormatRepairAllowed(request) || previewReportFamilyRepairAllowed(request));
    // R22: a judge call's format repair may go on to the one full re-ask after its patch (a third POST in the call).
    const judgeReAsk = formatRepair && previewJudgeCall(request);
    // Spec 2026-10-12 §4.4: one explicit level replaces whatever the request carried: the owner's table picks it per
    // step (absent = the row's default = today's request: "high" on an effort row, DEFAULT_ONLY on a row without one,
    // which the gateway treats exactly as "no level"). Decided once per call, so the unbilled resend below runs at it
    // too. Every POST of the call runs at that one level, its follow-ups to the same AI (the short follow-up, the full
    // re-ask) included: a follow-up at another level is another request, and Anthropic drops the cached start of a
    // request whose effort changed, so the follow-up would pay for its whole prompt again. The AI's `slip_fix` level is
    // the copy call's alone (a structure-repair call's own step, `previewThinkingStepOf`).
    // Run resilience (spec 2026-10-12, fix (b)): the step's allowance is this maker's own (`attemptScope`), so a
    // fallback that moves a call to another maker never finds the step spent by the makers it moved away from.
    // Addition D17: the run's own table when the runner resolves one per run (asked once, so every POST of the call and
    // its resend agree), else the config's.
    const levels = options.thinkingLevelsOf === undefined ? config.thinking_levels : options.thinkingLevelsOf(request.runId);
    const effort = previewThinkingLevelFor(levels, reviewed, previewThinkingStepOf(request));
    const level = previewThinkingLevelOnRequest(effort);
    const lengthRetry = previewLengthRetryOf(request, reviewed, effort);
    /**
     * The wait before the one resend after an unbilled refusal, and the reporter of that resend's outcome (null: the vendor
     * answered). Null when there is no resend: a model or price the gate no longer serves (it is not busy and will not come
     * back within the minute), or the busy model's coordinator gives up. The busy model's probe reports every outcome, so the
     * calls waiting on it are always released.
     */
    const unbilledResendTurn = async (refusal: unknown): Promise<((outcome: unknown) => void) | null> => {
      if (previewRefusalOf(refusal, PreviewModelNotServed) !== undefined) return null;
      if (previewCallWasVendorBusy(refusal)) {
        const turn = await busy.refusedBusy(reviewed.model, retryAfterOf(refusal));
        if (turn === "GIVE_UP") return null;
        if (turn === "PROBE") {
          try {
            await sleep(Math.max(PREVIEW_UNBILLED_RETRY_COOLDOWN_MS, (retryAfterOf(refusal) ?? 0) * 1000));
          } catch (error) {
            busy.probeOutcome(reviewed.model, "OTHER");
            throw error;
          }
          return (outcome) => {
            const kind = outcome === null ? "ANSWERED" : previewCallWasVendorBusy(outcome) ? "BUSY" : "OTHER";
            busy.probeOutcome(reviewed.model, kind, kind === "BUSY" ? retryAfterOf(outcome) : undefined);
          };
        }
        // RESEND: the probe was answered (or ended another way); this is this call's one resend.
        return (outcome) => { if (outcome === null) busy.answered(reviewed.model); };
      }
      // The gate's own unbilled refusals (its slots, or the vendor unreached / an unbilled error). A gate that could not reach
      // its vendor is marked before the minute's wait, not after it.
      if (providerCallGateUnsent(refusal)) {
        try { options.onGateUnsent?.(reviewed.provider); } catch { /* the hook never changes the call */ }
        if (request.undeliveredOnce === true) return null;
      }
      await sleep(PREVIEW_UNBILLED_RETRY_COOLDOWN_MS);
      return (outcome) => { if (outcome === null) busy.answered(reviewed.model); };
    };
    /**
     * A routed call's follow-up (the short follow-up or the full re-ask after a refused reply) is resent INSIDE the call after
     * an unbilled refusal, with the same wait (`followUpResend`): resending the whole call would pay its first send twice.
     */
    const once = request.singleSend === true;
    const routedFollowUps = formatRepair && !once && request.structureRepairRouted === true;
    const followUpResend = (refusal: unknown) => previewCallWasUnbilled(refusal) ? unbilledResendTurn(refusal) : Promise.resolve(null);
    const send = async () => {
      const tier = (await finalWriterCall()) ?? standard;
      return gateway.call({ ...request, thinkingLevel: level,
        ...(lengthRetry === undefined ? {} : { lengthRetry }),
        ...tier.caps,
        bound: tier.bound, maxAttemptsThisCall: storyRepair || formatRepair ? 2 : 1,
        attemptScope: "actor", ...(formatRepair || (once && storyRepair) ? { retryOnlyAfterContentRejection: true } : {}),
        ...(judgeReAsk ? { fullReAskAfterPatch: true } : {}),
        ...(routedFollowUps ? { followUpResend } : {}) });
    };
    /** The first send, after the coordinator admits it; an answer tells the coordinator. */
    const firstSend = async () => {
      if (!once) await busy.admit(reviewed.model);
      const result = await send();
      busy.answered(reviewed.model);
      return result;
    };
    if (storyRepair || once) return firstSend();
    return firstSend().catch(async (error: unknown) => {
      if (!previewCallWasUnbilled(error)) throw error;
      // A routed call that ends unbilled after more than one send is never sent whole again (that would send its first
      // send again): a refused follow-up had its one resend inside the call, and a refused retry with more room gets none.
      if (routedFollowUps && error instanceof TypedDomainError && error.code === "PROVIDER_CALL_FAILED"
        && ((error as { attempts?: unknown }).attempts as number) > 1) throw error;
      const report = await unbilledResendTurn(error);
      if (report === null) throw error;
      // Every way out of the resend reports its outcome (the busy model's probe releases its waiters on it).
      let outcome: unknown = error;
      try {
        const result = await send();
        outcome = null;
        return result;
      } catch (resendError: unknown) {
        outcome = resendError;
        throw resendError;
      } finally {
        report(outcome);
      }
    });
  } });
}
/** LG-A (spec 2026-10-15, L32; controller rulings 1 and 2): the preview's structure-repair model, at its `slip_fix` level. */
export const PREVIEW_STRUCTURE_REPAIR_MODEL = "claude-haiku-5-5" as const;

/**
 * LG-A: the preview's structure-repair route, from the configured targets: the target whose model is
 * PREVIEW_STRUCTURE_REPAIR_MODEL, through ITS OWN gateway (`gatewayOf`: already wrapped by withPreviewProviderCallPolicy,
 * so its gate, the busy coordinator and the owner's thinking table apply; a repair key's step is `slip_fix`), at the row's
 * whole answer cap and the preview deadline. Null when no such target is configured: every call keeps today's follow-ups.
 *
 * The bound is the one Haiku's preview-wrapped gateway applies anyway: `previewCallBound` sets every preview call's
 * deadline to PREVIEW_GLM_DEADLINE_MS and raises its token ceiling to at least PREVIEW_GLM_GENERATION_TOKEN_FLOOR (below
 * the row's), and the row's `outputBound` is what `previewTargetGatewayControls` caps `max_tokens` at. So the route
 * states exactly what the repair call is held to on the wire (32,768 tokens, 1,260,000 ms), never another promise.
 */
export function previewStructureRepairRoute(targets: readonly Readonly<{ providerRef: string; model: string }>[],
  gatewayOf: (providerRef: string) => ProviderGateway | undefined): StructureRepairRoute | null {
  const target = targets.find((candidate) => candidate.model === PREVIEW_STRUCTURE_REPAIR_MODEL);
  if (target === undefined) return null;
  const gateway = gatewayOf(target.providerRef);
  const row = previewModelRow(PREVIEW_STRUCTURE_REPAIR_MODEL);
  if (gateway === undefined || row === undefined) throw new TypeError("STRUCTURE_REPAIR_ROUTE_INVALID");
  return Object.freeze({ providerRef: target.providerRef, gateway,
    bound: Object.freeze({ tokenCeiling: row.outputBound, deadlineMs: PREVIEW_GLM_DEADLINE_MS }) });
}
/**
 * LG-A (Task 14 carry) — THE MOST THE MONEY SEAM CAN PROJECT FOR ONE STRUCTURE-REPAIR CALL on `route`: a body of
 * PREVIEW_REQUEST_BODY_MAX_BYTES (the repair carries the original's whole broken reply, so no smaller bound holds) and the
 * route's token ceiling, on the repair target. LG-B (pre-flight PF-B2.9): a repair call is STANDARD (previewCallTierOf),
 * so it never carries the policy's packetByteCap, and the gateway refuses a request body above
 * MAX_PROVIDER_REQUEST_PACKET_BYTES (256 KiB) before anything is sent: no larger repair is ever answered. (The guarded
 * fetch admits up to 1 MiB since LG-B, for the final writers' bodies only; it is no longer what holds the repair.)
 * Root 0's room adds this call, at that target's own price, to its first attempt and its retry: the sum
 * (apps/runner/src/map-stage.ts `rootZeroKeepRoomMicros`). Null for no route.
 */
export function previewStructureRepairCeiling(route: StructureRepairRoute | null):
  Readonly<{ providerRef: string; requestBytes: number; completionTokenCeiling: number }> | null {
  return route === null ? null : Object.freeze({ providerRef: route.providerRef, requestBytes: PREVIEW_REQUEST_BODY_MAX_BYTES,
    completionTokenCeiling: route.bound.tokenCeiling });
}
export interface PreviewBudgetExecution {
  readonly operationId: string;
  readonly requestBody: string;
  readonly requestSha256: string;
  readonly reservedUsd: string;
  /** LG-B deviation 2: only on a final-writer request (the gate's sixth key); a standard request's message is today's. */
  readonly callTier?: "FINAL_WRITER";
}
/**
 * A debate's call (kept-answer-mark.ts): the gate may keep its answer, if it cannot hand it over, for a later send of the same
 * bytes. The port sends the gate's `keepUntaken` member only to a gate that says it keeps answers. `beforeSendingAgain`: asked before the
 * port sends the call once more without that member; it throws to keep it (send-again-mark.ts).
 */
export type PreviewBudgetExecuteOptions = Readonly<{ keepUntaken?: true; beforeSendingAgain?: () => void }>;
/** Root-owned authority reserves atomically before any paid POST, then records or retains its charge. */
export interface PreviewBudgetPort {
  execute(input: PreviewBudgetExecution, signal?: AbortSignal, options?: PreviewBudgetExecuteOptions): Promise<Readonly<{ status: number; body: string }>>;
  /** R22 decision 28: the gate's free token count (its /count). Absent, or a refusal: the app falls back to its byte guard. */
  count?(requestBody: string, signal?: AbortSignal): Promise<number>;
  /**
   * Asks the gate, once, whether it keeps a debate's answer it could not hand over (its `/remaining` with `"keeps_untaken":true`),
   * and remembers the answer: true only when the gate says so. Until it is called, and after any failed read (a gate from before
   * refuses the question, which costs no call), the port never sends the gate's `keepUntaken` member. The runner calls it once
   * at its start (learnPreviewKeepsUntaken), so no call of a debate ever waits on it or asks `/remaining` for it.
   */
  learnKeepsUntaken?(): Promise<boolean>;
}
/** Each gate's port (Perplexity plan W2-1: the web search gate's too); a single port (the pre-PR-B form) is the DeepInfra gate's. */
export type PreviewBudgetPorts = Readonly<Partial<Record<PreviewGateName, PreviewBudgetPort>>>;
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** Spec 2026-10-12 §4.5: a body's effort is on the row's menu; "default" only as an absent member, never a wire word. */
function effortOnMenu(present: boolean, value: unknown, reviewed: PreviewModelRow): boolean {
  return present
    ? typeof value === "string" && value !== "default" && (reviewed.efforts as readonly string[]).includes(value)
    : reviewed.efforts.includes("default");
}
/**
 * Contract A §2: the DeepInfra (OpenAI) body the DeepInfra gate accepts for a row of its own. Reviewed sampling
 * (2026-10-12): a row with `sampling` requires exactly those members with exactly those numbers (a row without one
 * accepts none of them, as it accepts no other member), as the gate's DeepInfraProfile.body_valid does. Spec
 * 2026-10-12 §4.5: `reasoning_effort`, when present, is a word on the row's menu; absent only where the menu holds
 * "default".
 */
function deepInfraBodyAccepted(body: Record<string, unknown>, reviewed: PreviewModelRow, outputBound: number): boolean {
  if (reviewed.provider !== "deepinfra") return false;
  return openAiBodyAccepted(body, reviewed, outputBound, "max_tokens");
}
/**
 * The NanoGPT (OpenAI Chat Completions) body its gate accepts for a row of its own, as the gate's NanoGptProfile.body_valid
 * does: the same members as a DeepInfra body, with the answer limit under `max_completion_tokens`. The row has no
 * sampling and no JSON mode, so neither may appear.
 */
function nanoGptBodyAccepted(body: Record<string, unknown>, reviewed: PreviewModelRow, outputBound: number): boolean {
  if (reviewed.provider !== "nanogpt") return false;
  return openAiBodyAccepted(body, reviewed, outputBound, "max_completion_tokens");
}
/**
 * The body OpenAI's own gate accepts for its row, as the gate's OpenAiProfile.body_valid does: the NanoGPT body's members
 * (the answer limit under `max_completion_tokens`, no sampling, no JSON mode, the optional `prompt_cache_options`), and
 * both `store: false` and `service_tier: "default"` exactly, which every request must carry.
 */
function openAiDirectBodyAccepted(body: Record<string, unknown>, reviewed: PreviewModelRow, outputBound: number): boolean {
  if (reviewed.provider !== "openai") return false;
  return openAiBodyAccepted(body, reviewed, outputBound, "max_completion_tokens", OPENAI_REQUIRED_MEMBERS);
}
function openAiBodyAccepted(body: Record<string, unknown>, reviewed: PreviewModelRow, outputBound: number,
  limitMember: PreviewOutputTokensMember, fixed: Readonly<Record<string, unknown>> = {}): boolean {
  const hasResponseFormat = Object.hasOwn(body, "response_format");
  const responseFormat = body.response_format;
  if (hasResponseFormat && (!reviewed.jsonObject || !isPlainObject(responseFormat)
    || Object.keys(responseFormat).length !== 1 || !Object.hasOwn(responseFormat, "type") || responseFormat.type !== "json_object")) return false;
  const cacheMember = PROMPT_CACHE_MEMBER_OF[reviewed.provider];
  const hasCacheMember = cacheMember !== undefined && Object.hasOwn(body, cacheMember);
  if (hasCacheMember && !promptCacheMemberAccepted(cacheMember, body[cacheMember])) return false;
  const sampling = Object.entries(reviewed.sampling ?? {});
  const hasEffort = Object.hasOwn(body, "reasoning_effort");
  const required = ["model", limitMember, "messages", ...(hasEffort ? ["reasoning_effort"] : []),
    ...sampling.map(([key]) => key), ...Object.keys(fixed)];
  return Object.keys(body).length === required.length + (hasResponseFormat ? 1 : 0) + (hasCacheMember ? 1 : 0)
    && required.every(key => Object.hasOwn(body, key))
    && effortOnMenu(hasEffort, body.reasoning_effort, reviewed)
    && sampling.every(([key, value]) => typeof body[key] === "number" && body[key] === value)
    && Object.entries(fixed).every(([key, value]) => body[key] === value)
    && Number.isSafeInteger(body[limitMember]) && Number(body[limitMember]) >= 1 && Number(body[limitMember]) <= outputBound
    && chatMessagesAccepted(body.messages, hasCacheMember && cacheMember === "prompt_cache_options");
}
/**
 * The prompt-cache member each provider's gate takes (preview-models.ts `PREVIEW_PROMPT_CACHE_FORMS_BY_PROVIDER`): DeepInfra's
 * `prompt_cache_key`, NanoGPT's and OpenAI's `prompt_cache_options`. Any other provider takes none.
 */
const PROMPT_CACHE_MEMBER_OF: Readonly<Partial<Record<PreviewProviderName, "prompt_cache_key" | "prompt_cache_options">>> = Object.freeze({
  deepinfra: "prompt_cache_key", nanogpt: "prompt_cache_options", openai: "prompt_cache_options"
});
const PROMPT_CACHE_KEY_SHAPE = new RegExp(`^[0-9a-f]{${String(PROMPT_CACHE_KEY_HEX_CHARS)}}$`, "u");
/** `{"mode": "explicit"}` exactly: the explicit options, and the one breakpoint mark. */
function explicitMode(value: unknown): boolean {
  return isPlainObject(value) && Object.keys(value).length === 1 && value.mode === "explicit";
}
/** A cache member in its one exact shape, as the gate checks it: the fixed-length lowercase hex key, or explicit mode. */
function promptCacheMemberAccepted(member: "prompt_cache_key" | "prompt_cache_options", value: unknown): boolean {
  return member === "prompt_cache_key" ? typeof value === "string" && PROMPT_CACHE_KEY_SHAPE.test(value) : explicitMode(value);
}
/**
 * The chat messages the gates take (DeepInfraProfile, NanoGptProfile and OpenAiProfile body_valid): a non-empty list, each exactly {role,
 * content} with a system, user or assistant role and a text content; with explicit mode (`marked`), the FIRST message may
 * instead be the system message as exactly two text parts that are not only whitespace, the first exactly {type, text,
 * prompt_cache_breakpoint: {"mode": "explicit"}}, the second exactly {type, text}.
 */
function chatMessagesAccepted(messages: unknown, marked: boolean): boolean {
  const partsAccepted = (content: unknown): boolean => {
    if (!Array.isArray(content) || content.length !== 2) return false;
    const [first, second] = content as unknown[];
    return isTextBlock(first, ["type", "text", "prompt_cache_breakpoint"]) && explicitMode(first.prompt_cache_breakpoint)
      && isTextBlock(second, ["type", "text"]);
  };
  return Array.isArray(messages) && messages.length > 0
    && messages.every((message, index) => isPlainObject(message) && Object.keys(message).length === 2
      && Object.hasOwn(message, "role") && Object.hasOwn(message, "content")
      && (message.role === "system" || message.role === "user" || message.role === "assistant")
      && (typeof message.content === "string" || (marked && index === 0 && message.role === "system" && partsAccepted(message.content))));
}
/** A text block of exactly `keys`, whose text is not only whitespace. */
function isTextBlock(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return isPlainObject(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
    && value.type === "text" && typeof value.text === "string" && value.text.trim().length > 0;
}
/**
 * Prompt caching (owner approval 2026-10-12): the Anthropic `system` is either a text that is not only whitespace,
 * or exactly the adapter's two text blocks (anthropicCacheableSystem): the first exactly {type, text, cache_control}
 * with cache_control exactly {"type": "ephemeral"} (no ttl), the second exactly {type, text}. The gate's
 * AnthropicProfile.system_valid is the same rule (tests/unit/fixtures/anthropic-cache-bodies.json).
 */
function anthropicSystemAccepted(system: unknown): boolean {
  if (typeof system === "string") return system.trim().length > 0;
  if (!Array.isArray(system) || system.length !== 2) return false;
  const [first, second] = system as unknown[];
  if (!isTextBlock(first, ["type", "text", "cache_control"]) || !isTextBlock(second, ["type", "text"])) return false;
  const mark = first.cache_control;
  return isPlainObject(mark) && Object.keys(mark).length === 1 && mark.type === "ephemeral";
}
/** An accepted Anthropic body asks for a cache write when its system is the two-block form or its first turn is marked (LG-B). */
function anthropicBodyAsksCacheWrite(body: Record<string, unknown>): boolean {
  const first = Array.isArray(body.messages) ? body.messages[0] : undefined;
  return (Array.isArray(body.system) && anthropicSystemAccepted(body.system))
    || (isPlainObject(first) && Array.isArray(first.content) && anthropicMessagesAccepted(body.messages));
}
/**
 * The Anthropic `messages` the gate accepts (AnthropicProfile.messages_valid): roles alternating user/assistant, first
 * and last a user turn, each content a text that is not only whitespace; LG-B (L30): the FIRST turn may instead be 1..4
 * text blocks, the first exactly {type, text, cache_control: {"type": "ephemeral"}}, the rest exactly {type, text}.
 */
function anthropicMessagesAccepted(messages: unknown): boolean {
  const blocksAccepted = (content: unknown): boolean => {
    if (!Array.isArray(content) || content.length < 1 || content.length > 4) return false;
    const [first, ...rest] = content as unknown[];
    if (!isTextBlock(first, ["type", "text", "cache_control"]) || !rest.every((block) => isTextBlock(block, ["type", "text"]))) return false;
    const mark = first.cache_control;
    return isPlainObject(mark) && Object.keys(mark).length === 1 && mark.type === "ephemeral";
  };
  return Array.isArray(messages) && messages.length % 2 === 1
    && messages.every((message, index) => isPlainObject(message) && Object.keys(message).length === 2
      && message.role === (index % 2 === 0 ? "user" : "assistant")
      && (typeof message.content === "string" ? message.content.trim().length > 0 : index === 0 && blocksAccepted(message.content)));
}
/**
 * PR B, the wire contract's Anthropic body, exactly as the Anthropic gate checks it: `model`,
 * `max_tokens` (1..the tier's bound), `messages` (each exactly {role, content: non-empty text},
 * roles alternating user/assistant, first and last a user turn, as the adapter builds them; LG-B: the first turn may
 * be the marked material blocks, anthropicMessagesAccepted), an
 * optional `system` (a non-empty text, or the two blocks carrying the one cache mark:
 * anthropicSystemAccepted), and `output_config` exactly {"effort": <a word on the row's menu>} (spec 2026-10-12
 * §4.5; absent only where the menu holds "default", which no Anthropic row does). Nothing else, anywhere.
 */
function anthropicBodyAccepted(body: Record<string, unknown>, reviewed: PreviewModelRow, outputBound: number): boolean {
  if (reviewed.provider !== "anthropic") return false;
  const hasEffort = Object.hasOwn(body, "output_config");
  const required = ["model", "max_tokens", "messages", ...(hasEffort ? ["output_config"] : [])];
  const optional = Object.hasOwn(body, "system") ? 1 : 0;
  const messages = body.messages;
  const effort = body.output_config;
  return Object.keys(body).length === required.length + optional
    && required.every(key => Object.hasOwn(body, key))
    && (optional === 0 || anthropicSystemAccepted(body.system))
    && (hasEffort ? isPlainObject(effort) && Object.keys(effort).length === 1 && effortOnMenu(true, effort.effort, reviewed)
      : effortOnMenu(false, undefined, reviewed))
    && Number.isSafeInteger(body.max_tokens) && Number(body.max_tokens) >= 1 && Number(body.max_tokens) <= outputBound
    && anthropicMessagesAccepted(messages);
}
/** No key ever leaves the app for a gate: a key header on the guarded fetch is refused. */
function carriesKeyHeader(headers: RequestInit["headers"]): boolean {
  if (headers === undefined) return false;
  const names = [...new Headers(headers).keys()].map(name => name.toLowerCase());
  return names.some(name => name === "authorization" || name === "x-api-key" || name === "x-goog-api-key");
}
/**
 * Contract A §2/§3, PR B: the one fetch the preview's provider calls and probes go through. It
 * routes by the EXACT call URL to that provider's gate (DeepInfra chat completions to the DeepInfra
 * gate, Anthropic Messages to the Anthropic gate, NanoGPT chat completions to the NanoGPT gate, OpenAI's chat completions to the OpenAI
 * gate), so a call can only ever reach its own provider's socket. It sends only a body that
 * gate accepts for that body's reviewed row of THAT provider (exact keys, the row's effort and JSON switches and its reviewed sampling, at most 256 KiB for a standard call and 1 MiB
 * for a final writer (LG-B), with 1 <= max_tokens <= that tier's bound), never a key header, and reserves at that row's price (an Anthropic body carrying the one cache
 * mark: its input at the step's 5-minute cache-write price, 2026-10-12).
 *
 * Perplexity plan 2026-10-30, task W2-1: the exact search URL (PERPLEXITY_SEARCH_URL) goes to the web search gate's
 * port only, with a body that gate accepts (perplexitySearchBodyAccepted: exactly its reviewed members and bounds, at
 * most 16 KiB), never a key header, and a hold of exactly one search ($0.001, the gate's request_usd).
 *
 * The Provider Register must list a company, confirmed, before it is asked: a call to any other (`previewRowMayBeAsked`) ends here,
 * whatever settings version its debate runs on. Its gate is not asked, so nothing is reserved, counted or sent. The one way past
 * it is a set of made-up gates the whole-debate tests marked (kept-model-pass.ts), which no program can reach.
 */
export function createPreviewGuardedFetch(ports: PreviewBudgetPort | PreviewBudgetPorts,
  cacheMembers: PreviewCacheMemberFallback = PREVIEW_CACHE_MEMBER_FALLBACK): typeof fetch {
  const byProvider: PreviewBudgetPorts = typeof (ports as PreviewBudgetPort).execute === "function"
    ? Object.freeze({ deepinfra: ports as PreviewBudgetPort }) : ports as PreviewBudgetPorts;
  return async (input, init) => {
    if (init?.signal?.aborted) throw new DOMException("Private preview call canceled", "TimeoutError");
    const url = String(input);
    if (url === PERPLEXITY_SEARCH_URL) return previewGuardedSearch(byProvider, init);
    if (url === PREVIEW_ANTHROPIC_COUNT_TOKENS_URL) return previewGuardedCount(byProvider, init);
    const provider: PreviewProviderName | undefined = url === `${PREVIEW_DEEPINFRA_BASE_URL}/chat/completions` ? "deepinfra"
      : url === PREVIEW_ANTHROPIC_MESSAGES_URL ? "anthropic"
      : url === PREVIEW_NANOGPT_CHAT_COMPLETIONS_URL ? "nanogpt"
      : url === OPENAI_CHAT_COMPLETIONS_URL ? "openai" : undefined;
    if (provider === undefined || init?.method !== "POST" || typeof init.body !== "string"
      || Buffer.byteLength(init.body, "utf8") > PREVIEW_CALL_TIER_LIMITS.FINAL_WRITER.requestBodyMaxBytes
      || carriesKeyHeader(init.headers)) refused();
    let decoded: unknown; try { decoded = JSON.parse(init!.body as string); } catch { return refused(); }
    if (!isPlainObject(decoded)) return refused();
    const reviewed: PreviewModelRow = previewModelRow(decoded.model) ?? refused();
    if (!previewRowMayBeAsked(reviewed) && !keptModelsPass(ports)) throw new PreviewModelNotServed("COMPANY_NOT_ON_REGISTER");
    const port = byProvider[provider];
    const beforeSendingAgain = askBeforeSendingAgainOf(init);
    /**
     * One send of one body: checked as the gate checks it, then reserved and sent. LG-B deviation 2: a body over a standard
     * call's caps is a final writer's (only the call policy can make one). The reservation is UTF-8 bytes + template
     * allowance and the tier's full output bound, including hidden reasoning; a body carrying the Anthropic cache mark
     * reserves its whole input at the step's 5-minute cache-write price, as the gate does.
     */
    const send = async (body: string, value: Record<string, unknown>): Promise<Response> => {
      const bodyBytes = Buffer.byteLength(body, "utf8");
      const tier = previewCallTierOfBody(reviewed, bodyBytes, value[previewProviderOutputTokensMember(provider)]);
      const outputBound = previewTierOutputBound(reviewed, tier);
      if (!(provider === "deepinfra" ? deepInfraBodyAccepted(value, reviewed, outputBound)
        : provider === "nanogpt" ? nanoGptBodyAccepted(value, reviewed, outputBound)
        : provider === "openai" ? openAiDirectBodyAccepted(value, reviewed, outputBound)
        : anthropicBodyAccepted(value, reviewed, outputBound))) refused();
      if (port === undefined) {
        // A configured provider without its gate: nothing is reserved or sent.
        throw new TypedDomainError("PROVIDER_CALL_FAILED", "Private preview gate for this provider is not configured");
      }
      const reserved = previewReservationNanoUsd(reviewed, bodyBytes,
        { cacheWrite: provider === "anthropic" && anthropicBodyAsksCacheWrite(value), tier });
      const execution: PreviewBudgetExecution = { operationId: randomUUID(), requestBody: body,
        requestSha256: createHash("sha256").update(body).digest("hex"), reservedUsd: previewNanoUsdText(reserved),
        ...(tier === "FINAL_WRITER" ? { callTier: "FINAL_WRITER" as const } : {}) };
      const signal = init!.signal ?? undefined;
      // A debate's call (its prompt on record) says so to its port, which tells only a gate that keeps answers.
      const result = await (keepUntakenMarked(init) ? port.execute(execution, signal, { keepUntaken: true, ...(beforeSendingAgain === undefined ? {} : { beforeSendingAgain }) })
        : port.execute(execution, signal));
      return new Response(result.body, { status: result.status, headers: { "content-type": "application/json" } });
    };
    // A gate this process found taking no prompt-cache member gets every body without one, so a call's later sends still
    // start with its first send's bytes.
    const plain = provider === "anthropic" ? null : promptCacheMembersRemoved(decoded);
    if (plain !== null && cacheMembers.refusedBy.has(provider)) return send(JSON.stringify(plain), { ...plain });
    try {
      return await send(init!.body as string, decoded);
    } catch (error) {
      // A gate installed before the prompt-cache members refuses a body with one (REQUEST_PARAMETERS_INVALID, which it
      // reports as STOPPED) before it reserves anything, and stays active. The same send goes once more without the
      // member, inside this one attempt: accepted, the gate is known not to take them until this process restarts, and one
      // operator line says so; refused too, that refusal goes on exactly as any refusal does.
      if (plain === null || !(error instanceof PreviewAuthorityStoppedWhileActive)) throw error;
      beforeSendingAgain?.();
      const answered = await send(JSON.stringify(plain), { ...plain });
      if (!cacheMembers.refusedBy.has(provider)) {
        cacheMembers.refusedBy.add(provider);
        cacheMembers.notice(provider);
      }
      return answered;
    }
  };
}
/**
 * The fetch of a hosted site without the budget gates, whose guard would refuse these calls: nothing is sent to a company that is not
 * on the Register, nor a model its company passes on. The refusal is the guard's own, so the AI is left out just the same. A listed
 * company's answer that points elsewhere ends the call: followed, it would carry the text to an address nobody looked at.
 */
export function createRegisterOnlyFetch(next: typeof fetch): typeof fetch {
  return async (input, init) => {
    let model: unknown;
    try { model = (JSON.parse(String(init?.body)) as { model?: unknown }).model; } catch { /* No model named: decided by the address alone. */ }
    if (!textMayGoTo(input instanceof Request ? input.url : String(input), model)) throw new PreviewModelNotServed("COMPANY_NOT_ON_REGISTER");
    return next(input, { ...init, redirect: "error" });
  };
}
/**
 * What the guarded fetch remembers of the gates that refused a prompt-cache member, and how it tells the operator: the
 * gates found so (each told once), and the one line. The default is this process's own, so every guarded fetch of the
 * process shares it; a test hands in its own.
 */
export type PreviewCacheMemberFallback = Readonly<{ refusedBy: Set<PreviewProviderName>; notice: (gate: PreviewProviderName) => void }>;
/** The operator line: a fixed code and the gate's name, nothing else. */
export function previewCacheMembersRefusedLine(gate: PreviewProviderName): string {
  return JSON.stringify({ kind: "DEBATEAI_PREVIEW_GATE", event: "PREVIEW_GATE_TAKES_NO_CACHE_MEMBERS", gate });
}
const PREVIEW_CACHE_MEMBER_FALLBACK: PreviewCacheMemberFallback = Object.freeze({
  refusedBy: new Set<PreviewProviderName>(),
  notice: (gate: PreviewProviderName) => { console.warn(previewCacheMembersRefusedLine(gate)); }
});
/**
 * R22 decision 28: one free token count through the Anthropic gate, which holds the key (its /count: nothing reserved or charged).
 * The body is what a call would send, without `max_tokens` and the effort.
 */
async function previewGuardedCount(ports: PreviewBudgetPorts, init: RequestInit | undefined): Promise<Response> {
  if (init?.method !== "POST" || typeof init.body !== "string"
    || Buffer.byteLength(init.body, "utf8") > PREVIEW_CALL_TIER_LIMITS.FINAL_WRITER.requestBodyMaxBytes || carriesKeyHeader(init.headers)) refused();
  const body = init!.body as string;
  let decoded: unknown; try { decoded = JSON.parse(body); } catch { return refused(); }
  if (!isPlainObject(decoded)) return refused();
  const reviewed = previewModelRow(decoded.model) ?? refused();
  const members = Object.keys(decoded).filter(key => key !== "system").sort().join();
  if (reviewed.provider !== "anthropic" || members !== "messages,model" || !anthropicMessagesAccepted(decoded.messages)
    || (Object.hasOwn(decoded, "system") && !anthropicSystemAccepted(decoded.system))) refused();
  const port = ports.anthropic;
  if (port?.count === undefined) throw new TypedDomainError("PROVIDER_CALL_FAILED", "Private preview gate for this provider is not configured");
  const tokens = await port.count(body, init!.signal ?? undefined);
  return new Response(JSON.stringify({ input_tokens: tokens }), { status: 200, headers: { "content-type": "application/json" } });
}
/** Perplexity plan W2-1: one web search through its own gate (see createPreviewGuardedFetch). */
async function previewGuardedSearch(ports: PreviewBudgetPorts, init: RequestInit | undefined): Promise<Response> {
  if (init?.method !== "POST" || typeof init.body !== "string"
    || Buffer.byteLength(init.body, "utf8") > PERPLEXITY_SEARCH_REQUEST_MAX_BYTES || carriesKeyHeader(init.headers)) refused();
  const body = init!.body as string;
  let decoded: unknown; try { decoded = JSON.parse(body); } catch { return refused(); }
  if (!perplexitySearchBodyAccepted(decoded)) refused();
  if (!companyOnRegister("perplexity")) throw new PreviewModelNotServed("COMPANY_NOT_ON_REGISTER");
  const port = ports.perplexity;
  // No search gate configured: nothing is reserved or sent.
  if (port === undefined) throw new TypedDomainError("PROVIDER_CALL_FAILED", "Private preview gate for this provider is not configured");
  const result = await port.execute({ operationId: randomUUID(), requestBody: body,
    requestSha256: createHash("sha256").update(body).digest("hex"),
    reservedUsd: previewNanoUsdText(PERPLEXITY_SEARCH_REQUEST_NANO_USD) }, init!.signal ?? undefined);
  return new Response(result.body, { status: result.status, headers: { "content-type": "application/json" } });
}
/**
 * Step 1 (owner, 2026-10-08): the v2 gate refuses with 409 and {"error": CODE}. The team's day
 * being used up is the product's daily code (a run-level spend stop lifted by the next day).
 * Too many calls in flight (CONCURRENCY_LIMIT_REACHED) is the gate's own 429: nothing was
 * reserved, and the same call fits once one in flight settles, so it is the transient transport
 * failure every vendor 429 already is (PROVIDER_CALL_FAILED: the gateway wraps it, the runner
 * cools down and retries), never a money stop. Owner ruling R4 (2026-10-11): it is also unbilled
 * (PreviewUnbilledRefusal: a REFUSED row, and the one 60-second resend). Every other refusal, and
 * any body that is not exactly that shape, keeps the per-run money code.
 */
const PREVIEW_DAILY_REFUSALS: ReadonlySet<string> = new Set(["TEAM_DAILY_BUDGET_REACHED", "DAILY_CALL_LIMIT_REACHED"]);
/**
 * Owner ruling 5 (2026-10-10): a call the gate proves never billed (PROVIDER_NOT_REACHED: the
 * connect or TLS handshake failed before a byte was written; PROVIDER_REFUSED_UNBILLED: a vendor
 * 429/529 with no usage and a provably unbilled body) released its hold, so it is the same
 * transient failure as a busy gate: PROVIDER_CALL_FAILED (as PreviewUnbilledRefusal, which
 * withPreviewProviderCallPolicy sends once more after its cooldown), never a money stop. The gate
 * must list both codes as public refusals for them to arrive here. Gate v4 (2026-10-12) adds MODEL_COOLING: the
 * gate refused one busy model's call before reserving or sending anything, which the app reads as the vendor's own
 * unbilled refusal (`PreviewModelCooling`). Review 2026-10-12 adds PROVIDER_ERROR_UNBILLED: the vendor answered with an
 * error that bills nothing but does not say it is busy (Anthropic's 400/404/413/500); the gate counts it toward its
 * five-in-a-row streak, as before gate v4, and the app reads it as the plain `PreviewUnbilledRefusal`, never "busy".
 * Side-by-side spec §9 (D6) adds PREVIEW_NOT_SERVED_REFUSALS: MODEL_NOT_ALLOWED (the GO no longer carries this model's
 * row) and RESERVATION_MISMATCH (the GO prices this call differently), both refused before any reservation. During an
 * upload an older release's debate can meet either while the gate already serves the new release; reading them as the
 * run's money ceiling (as the opaque STOPPED they were) would stop a debate for a model it can do without, so the app
 * reads them as that model sitting out (`PreviewModelNotServed`). An older app reads the new codes as unknown: its
 * catch-all money mapping, WITHOUT the `/remaining` read it makes only for an exact STOPPED. So not exactly as before:
 * on a gate that is also halted, an older release's debate now gets a money stop where STOPPED plus `/remaining` gave
 * it a sit-out (gate unavailable). Both codes are refused before any reservation, so nothing is charged either way.
 */
const PREVIEW_NOT_SERVED_REFUSALS: ReadonlySet<string> = new Set<PreviewNotServedRefusal>([
  "MODEL_NOT_ALLOWED", "RESERVATION_MISMATCH"
]);
const turnedAwayErrors = new WeakMap<object, PreviewTurnedAway>();
/** Keeps the gate's reason beside the error its refusal is read as; a gate that says none, or an unknown one, leaves it as it is. */
function withTurnedAway<E extends Error>(error: E, status: number | undefined, row: unknown): E {
  const why = status === 409 && typeof row === "object" && row !== null ? (row as Record<string, unknown>).turned_away : undefined;
  const known = PREVIEW_TURNED_AWAY.find((one) => one === why);
  if (known !== undefined) turnedAwayErrors.set(error, known);
  return error;
}
/** The gate's reason for turning this call away, from the error or what caused it; undefined when the gate did not say one. */
export function previewTurnedAwayOf(error: unknown): PreviewTurnedAway | undefined {
  let at = error;
  for (let step = 0; step < 5 && typeof at === "object" && at !== null; step += 1) {
    const why = turnedAwayErrors.get(at);
    if (why !== undefined) return why;
    at = (at as { cause?: unknown }).cause;
  }
  return undefined;
}
const PREVIEW_TRANSIENT_REFUSALS: ReadonlySet<string> = new Set(["CONCURRENCY_LIMIT_REACHED", "PROVIDER_NOT_REACHED", "PROVIDER_REFUSED_UNBILLED", "PROVIDER_ERROR_UNBILLED", "MODEL_COOLING"]);
function previewAuthorityRefusal(status: number | undefined, row: unknown): TypedDomainError {
  const code = status === 409 && typeof row === "object" && row !== null && !Array.isArray(row)
    ? (row as Record<string, unknown>).error : undefined;
  if (typeof code === "string" && PREVIEW_DAILY_REFUSALS.has(code)) {
    return new TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "Private preview team budget for today is used up");
  }
  if (typeof code === "string" && PREVIEW_TRANSIENT_REFUSALS.has(code)) {
    // Owner ruling R4 (2026-10-11): the gate's own concurrency refusal reserved and sent nothing, so it
    // is unbilled like the other two: a REFUSED row no count includes, and the one 60-second resend.
    // R-d (2026-10-12): only the vendor's refusal says the model is busy; the gate's own two never do.
    if (code === "PROVIDER_REFUSED_UNBILLED") return new PreviewVendorRefusedUnbilled();
    // Gate v4: the gate's cool-off for one busy model is the same "this model is busy" as the vendor's refusal.
    if (code === "MODEL_COOLING") return new PreviewModelCooling((row as Record<string, unknown>).retry_after);
    // Parallel calls §3.4: the gate could not get an answer out of the vendor (never reached, or an unbilled error).
    if (code === "PROVIDER_ERROR_UNBILLED") return new PreviewGateUnsent("Private preview vendor answered with an error that was not billed");
    if (code === "PROVIDER_NOT_REACHED") return new PreviewGateUnsent();
    return new PreviewUnbilledRefusal("Private preview gate is at its limit of calls in flight");
  }
  // Side-by-side §9: this model or this price is not served by this GO (refused before any reservation): it sits out.
  if (typeof code === "string" && PREVIEW_NOT_SERVED_REFUSALS.has(code)) {
    return new PreviewModelNotServed(code as PreviewNotServedRefusal);
  }
  // Gate v4: the gate says outright that it was already halted when the call arrived, before reserving anything.
  if (code === "AUTHORITY_HALTED") return new PreviewGateUnavailable();
  // Slow answer (2026-10-12): the call was sent and failed or ran out of time at the vendor; the gate booked its whole
  // reservation and stays active. A billed transport failure, never money, never unbilled, never "unavailable".
  if (code === PROVIDER_CHARGE_BOOKED_MAX) return new PreviewChargeBookedMax();
  return new TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", "Private preview authority stopped or refused the request");
}
/**
 * Run resilience (spec docs/superpowers/specs/2026-10-12-preview-run-resilience-design.md, fix (c)) — A HALTED GATE
 * IS UNAVAILABLE, NOT MONEY. On 2026-10-11 the DeepInfra gate halted (its daily unbilled ceiling) and refused the next
 * call PREVIEW_TEST_AUTHORITY_STOPPED, which `previewAuthorityRefusal` reads as the run's money ceiling; the preview
 * then had no run money seam, so that was a misdiagnosis (its runner has one since the preview runs in hosted mode,
 * apps/runner/src/main.ts; a STOPPED refusal still never charges it, NV-50), and
 * the serve fallback then walked every maker behind the same halted gate. A STOPPED refusal now asks the gate's
 * read-only `/remaining` (preview-remaining.ts, on the same socket): a gate that is not active, or whose window is
 * shut, is UNAVAILABLE. The code is never a spend stop, the call is never resent (it is not an unbilled refusal),
 * and the gateway still records its FAILED row (counted against this maker only, fix (b)). Any other `/remaining`
 * answer, or none, keeps today's mapping. Gate v4 (2026-10-12) made the "gate change, later": a gate that is already
 * halted when a call arrives now says so itself (AUTHORITY_HALTED, found before anything is reserved), which is read
 * as UNAVAILABLE straight away, without asking `/remaining`. STOPPED stays the gate's word for everything else (a halt
 * after the call was reserved, or doubt about whether it was sent), and an older gate that only says STOPPED keeps
 * the `/remaining` read above.
 */
export const PROVIDER_GATE_UNAVAILABLE = "PROVIDER_GATE_UNAVAILABLE" as const;
/**
 * Slow answer (owner ruling 2026-10-12): the gate's public refusal for a call it reserved and SENT whose vendor
 * connection then failed or ran past the gate's deadline (1,200 s), or (owner ruling 2026-10-15, DeepInfra) whose vendor
 * answered a server error (HTTP 500 to 599) without any billing field. The gate books the call's whole reservation as its
 * charge (ledger state settled_reserved_max) and stays active. Before, it answered PREVIEW_TEST_AUTHORITY_STOPPED,
 * which the app read as the run's money ceiling. It is the app's own sent-and-failed transport failure: the code is
 * PROVIDER_CALL_FAILED (so the gateway records a billed FAILED attempt and the runner cools down and retries as after
 * any transport failure), it is never a ProviderUnbilledRefusal (no REFUSED row, no 60-second resend), never a money
 * code, never gate-unavailable, and no `/remaining` is read for it.
 */
export const PROVIDER_CHARGE_BOOKED_MAX = "PROVIDER_CHARGE_BOOKED_MAX" as const;
// NV-50: a ProviderSentBilledFailure, so the gateway charges the attempt as unanswered at its projected maximum.
export class PreviewChargeBookedMax extends ProviderSentBilledFailure {
  constructor() { super("Private preview vendor call failed after it was sent; the gate booked its full reservation"); }
}
export class PreviewGateUnavailable extends TypedDomainError {
  constructor() { super(PROVIDER_GATE_UNAVAILABLE, "Private preview gate is halted or its window is shut"); }
}
/**
 * The gate answered STOPPED and then said it is active, with its window open: today's reading, a money stop, under its
 * own class so the guarded fetch can tell this refusal apart (a body the gate does not take, refused before any hold, is
 * one of its causes). Every other reader sees the same code and message as before.
 */
export class PreviewAuthorityStoppedWhileActive extends TypedDomainError {
  constructor() { super("RUN_COST_ENVELOPE_MONEY_REACHED", "Private preview authority stopped or refused the request"); }
}
/** The refusal itself, or the gateway's PROVIDER_CALL_FAILED with it as its cause. */
export function providerCallGateUnavailable(error: unknown): boolean {
  const unavailable = (value: unknown): boolean => value instanceof TypedDomainError && value.code === PROVIDER_GATE_UNAVAILABLE;
  return unavailable(error) || (typeof error === "object" && error !== null && unavailable((error as { cause?: unknown }).cause));
}
/** The one refusal that asks `/remaining`: a 409 whose body is exactly {"error": "PREVIEW_TEST_AUTHORITY_STOPPED", …}. */
function previewAuthorityStopped(status: number | undefined, row: unknown): boolean {
  return status === 409 && typeof row === "object" && row !== null && !Array.isArray(row)
    && (row as Record<string, unknown>).error === "PREVIEW_TEST_AUTHORITY_STOPPED";
}
/**
 * Run resilience (spec 2026-10-12, fix (d)): what the runner's per-run sit-out book needs to know of a reviewed ref
 * on the preview — the gate its calls go through and the model it serves. Undefined off the preview, where the
 * runner builds no book (hosted and local unchanged).
 */
export function previewRunResilience(config: PreviewGateSettings | undefined): Readonly<{
  gateOf: (providerRef: string) => string | undefined;
  modelOf: (providerRef: string) => string | undefined;
}> | undefined {
  if (config === undefined) return undefined;
  return Object.freeze({
    gateOf: (providerRef: string) => previewModelRowForRef(providerRef)?.provider,
    modelOf: (providerRef: string) => previewModelRowForRef(providerRef)?.model
  });
}
/**
 * NV-58 (security audit run 3): what the port does when its caller gives up. "DESTROY" (the default, every caller
 * today) tears the connection down, so a gate that already dispatched and settled the call meets a lost paid reply and
 * halts. "HALF_CLOSE", once the whole request is written, rejects the caller and half-closes the socket instead: before
 * dispatch the gate reads the EOF as a cancel and sends nothing; after it, the reply is read here and dropped. Only for
 * a caller whose own limit is far inside the gate's call deadline (the API's fast language check), so the gate never
 * meets a lost paid reply from it.
 */
export type PreviewBudgetRpcOptions = Readonly<{
  onAbort?: "DESTROY" | "HALF_CLOSE";
  /** The tests' seam: where the port asks whether its gate keeps answers (default: the gate's own `/remaining`). */
  keepsUntaken?: Readonly<{ remaining?: PreviewRemainingPort }>;
}>;
/** Local IPC only: application principals never receive the provider credential or ledger write access. */
export function createPreviewBudgetRpcPort(
  config: PreviewGateSettings, socketPath: string = config.budget_socket,
  // Fix (c): the same gate's read-only `/remaining`, asked only after a STOPPED refusal.
  handedRemaining?: PreviewRemainingPort,
  options: PreviewBudgetRpcOptions = {}
): PreviewBudgetPort {
  const remaining = handedRemaining ?? createPreviewRemainingRpcPort({ budget_socket: socketPath, scope_id: config.scope_id });
  // Whether the gate keeps answers is asked of its own `/remaining` (a caller that hands in its own `/remaining` port is asked
  // through that one), only when `learnKeepsUntaken` is called: the runner does so once, at its start. A call never asks it.
  const keepsPort = options.keepsUntaken?.remaining ?? handedRemaining
    ?? createPreviewRemainingRpcPort({ budget_socket: socketPath, scope_id: config.scope_id }, undefined, { keepsUntaken: true });
  let keeps = false;
  return Object.freeze({ async learnKeepsUntaken() {
    try {
      keeps = (await keepsPort.remaining()).keepsUntakenAnswers === true;
    } catch {
      keeps = false;
    }
    return keeps;
  }, count(requestBody: string, signal?: AbortSignal) {
    return new Promise<number>((resolve, reject) => {
      const data = JSON.stringify({ scope_id: config.scope_id, requestBody });
      const request = httpRequest({ socketPath, path: "/count", method: "POST",
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(data) } }, response => {
        const chunks: Buffer[] = [];
        const unread = new TypedDomainError("PROVIDER_TOKEN_COUNT_UNAVAILABLE", "No token count");
        response.on("data", (chunk: Buffer) => { chunks.push(chunk); });
        response.on("error", () => reject(unread));
        response.on("close", () => { if (!response.complete) reject(unread); });
        response.on("end", () => {
          let tokens: unknown;
          try { tokens = (JSON.parse(Buffer.concat(chunks).toString("utf8")) as { input_tokens?: unknown }).input_tokens; } catch { reject(unread); return; }
          if (response.statusCode !== 200 || !Number.isSafeInteger(tokens) || Number(tokens) < 0) { reject(unread); return; }
          resolve(Number(tokens));
        });
      });
      const canceled = () => request.destroy(new Error("Private preview call canceled"));
      signal?.addEventListener("abort", canceled, { once: true });
      if (signal?.aborted) canceled();
      request.on("close", () => signal?.removeEventListener("abort", canceled));
      request.setTimeout(PREVIEW_GATE_IPC_TIMEOUT_MS, () => request.destroy());
      request.on("error", () => reject(new TypedDomainError("PROVIDER_TOKEN_COUNT_UNAVAILABLE", "No token count")));
      request.end(data);
    });
  }, execute(input: PreviewBudgetExecution, signal?: AbortSignal, executeOptions?: PreviewBudgetExecuteOptions) {
    if (executeOptions?.keepUntaken !== true || !keeps) return post(input, signal);
    return post({ ...input, keepUntaken: true }, signal).catch(async (error: unknown) => {
      // A gate from before kept answers (an upload rolled back under a running runner) refuses the member before it reserves
      // anything and stays active, which reads as PreviewAuthorityStoppedWhileActive. The same send goes once more without the
      // member: answered, the gate is known not to take it until the runner's next start; refused too, that refusal goes on
      // as any refusal does, and nothing of the member is learned.
      if (!(error instanceof PreviewAuthorityStoppedWhileActive)) throw error;
      executeOptions.beforeSendingAgain?.();
      const answered = await post(input, signal);
      keeps = false;
      return answered;
    });
  } });
  /** One /complete. `keepUntaken`: the gate's own member, only on a debate's call to a gate that keeps answers. */
  function post(input: PreviewBudgetExecution & Readonly<{ keepUntaken?: true }>, signal?: AbortSignal) {
    return new Promise<Readonly<{ status: number; body: string }>>((resolve, reject) => {
      const data = JSON.stringify({ scope_id: config.scope_id, ...input });
      const request = httpRequest({ socketPath, path: "/complete", method: "POST",
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(data) } }, response => {
        const chunks: Buffer[] = []; let bytes = 0;
        // A destroy without an error emits only 'close': settle first, so the call can never hang.
        response.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes <= 8 * 1024 * 1024) { chunks.push(chunk); return; }
          reject(new TypedDomainError("PROVIDER_USAGE_UNREPORTED", "Private preview authority response too large"));
          response.destroy();
        });
        response.on("error", () => reject(new TypedDomainError("PROVIDER_USAGE_UNREPORTED", "Private preview authority response unavailable")));
        // A reply that closes before its end is unreadable; after 'end' this reject is a no-op.
        response.on("close", () => { if (!response.complete) reject(new TypedDomainError("PROVIDER_USAGE_UNREPORTED", "Private preview authority response unavailable")); });
        response.on("end", () => {
          let result: unknown; try { result = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { reject(new TypedDomainError("PROVIDER_USAGE_UNREPORTED", "Private preview authority response invalid")); return; }
          const row = result as Record<string, unknown>;
          if (response.statusCode !== 200 || typeof row !== "object" || row === null || !Number.isInteger(row.status) || typeof row.body !== "string") {
            const said = <E extends Error>(error: E): E => withTurnedAway(error, response.statusCode, row);
            const refusal = said(previewAuthorityRefusal(response.statusCode, row));
            if (!previewAuthorityStopped(response.statusCode, row)) { reject(refusal); return; }
            // Fix (c): STOPPED asks whether the gate itself is halted; a failed read keeps today's mapping.
            remaining.remaining(signal).then(
              (gate) => reject(said(gate.state !== "active" || !gate.windowOpen ? new PreviewGateUnavailable()
                : refusal.code === "RUN_COST_ENVELOPE_MONEY_REACHED" ? new PreviewAuthorityStoppedWhileActive() : refusal)),
              () => reject(refusal)
            );
            return;
          }
          resolve({ status: Number(row.status), body: row.body });
        });
      });
      const canceled = () => {
        const socket = request.socket;
        if (options.onAbort === "HALF_CLOSE" && request.writableFinished && socket !== null && !socket.destroyed) {
          // NV-58: the whole request reached the gate. Half-close: before dispatch the gate reads the EOF as a cancel and
          // sends nothing; after it, its reply is read here and dropped, so the gate never meets a lost paid reply.
          reject(new TypedDomainError("PROVIDER_USAGE_UNREPORTED", "Private preview authority unavailable"));
          socket.end();
          return;
        }
        request.destroy(new Error("Private preview call canceled"));
      };
      signal?.addEventListener("abort", canceled, { once: true });
      if (signal?.aborted) canceled();
      request.on("close", () => signal?.removeEventListener("abort", canceled));
      request.setTimeout(PREVIEW_GATE_IPC_TIMEOUT_MS, () => request.destroy());
      request.on("error", () => reject(new TypedDomainError("PROVIDER_USAGE_UNREPORTED", "Private preview authority unavailable")));
      request.end(data);
    });
  }
}
/**
 * The runner's start: each model gate's port asks its gate once whether it keeps answers (`learnKeepsUntaken`), all at once. The
 * web search gate is not asked: a search is never a debate's marked call. A gate that cannot be read keeps none for this runner.
 */
export async function learnPreviewKeepsUntaken(ports: PreviewBudgetPorts): Promise<void> {
  await Promise.all(Object.entries(ports).filter(([gate]) => gate !== PERPLEXITY_SEARCH_VENDOR)
    .map(async ([, port]) => { await port?.learnKeepsUntaken?.(); }));
}
/**
 * PR B: one RPC port per gate this config names (DeepInfra on `budget_socket`, Anthropic on
 * `anthropic_budget_socket`, NanoGPT on `nanogpt_budget_socket` and OpenAI on `openai_budget_socket` when set;
 * Perplexity plan W2-1: the web search gate on `perplexity_budget_socket` when set).
 * The guarded fetch routes each call to its own gate's port.
 */
export function createPreviewBudgetRpcPorts(config: PreviewGateSettings, options: PreviewBudgetRpcOptions = {}): PreviewBudgetPorts {
  const ports: Partial<Record<PreviewGateName, PreviewBudgetPort>> = {};
  for (const gate of ["deepinfra", ...Object.keys(PREVIEW_GATE_SOCKET_KEYS)] as PreviewGateName[]) {
    const socket = previewGateSocket(config, gate);
    // NV-58: `undefined` keeps the default `/remaining` port for that socket.
    if (socket !== undefined) ports[gate] = createPreviewBudgetRpcPort(config, socket, undefined, options);
  }
  return Object.freeze(ports);
}
