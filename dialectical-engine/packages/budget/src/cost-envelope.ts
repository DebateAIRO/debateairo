/**
 * V-28 (finding DL4-F2) — THE SPENDING CEILING, IN MONEY.
 *
 * Everything in this file is pure arithmetic and pure decision. It holds no
 * pool, opens no socket and knows nothing about a deployment mode, so the
 * provider gateway can be given a SEAM (`assertCallAllowed` / `recordCall`)
 * without `@debateai/providers` taking a dependency on the ledger, and so every
 * rule below is testable without a database.
 *
 * MONEY IS AN INTEGER, ALWAYS. The unit is one USD micro-unit — 1e-6 of a US
 * dollar — chosen because it is small enough that a per-token price is a whole
 * number for every vendor quoted in dollars per million tokens, and because an
 * integer sum is exact at any length. A float would drift, and a drifting
 * ceiling is not a ceiling. `x_cost_usd`, the OpenAI-compatible extension some
 * relays return, is never the charge. The list-price figure is vendor-reported
 * TOKENS times the price configured with the target; a settled charge
 * (`settledChargeForUsage`) is the vendor's own cost figure for the call when
 * the target names where its reply carries one, read from its decimal text into
 * whole micro-units and never above the list-price figure.
 *
 * Every division rounds UP. A rounding error can then only ever make the run
 * stop EARLIER than the truth, never later, which is the direction a spending
 * ceiling must fail in.
 */
import { TypedDomainError } from "@debateai/kernel";
import type { SpendScope } from "./person-allowance.js";
import { decideMonthWall } from "./room.js";

/** The fixed small unit: 1 USD = 1 000 000 micro-units. */
export const COST_MICROS_PER_USD = 1_000_000 as const;

/**
 * One currency, named once. V-28's envelopes are quoted in money and every
 * vendor this deployment reaches quotes in US dollars; a second currency is a
 * conversion rate, which is a rate nobody has sealed. A row naming anything
 * else is refused rather than converted.
 */
export const COST_ENVELOPE_CURRENCY = "USD" as const;

/** The refusal a gateway call gets when its own run's money envelope is spent. */
export const RUN_COST_ENVELOPE_MONEY_REACHED = "RUN_COST_ENVELOPE_MONEY_REACHED" as const;

/**
 * Debate shape (controller rulings T12-R0, T12-R1): the refusal of a call that names a room to keep (`keepRoomMicros`,
 * only the map's calls) and would fit WITHOUT that room. The run's money is NOT spent: only the map stops (its code
 * fallbacks finish it); the arguing goes on and every later call is decided as today. Never a run-level spend stop.
 */
export const RUN_COST_ENVELOPE_ROOM_KEPT = "RUN_COST_ENVELOPE_ROOM_KEPT" as const;

/**
 * Engine money rule, Task M1 (spec 2026-09-26 §14.4.1) — WHICH PART OF A RUN A
 * CALL BELONGS TO. `SERVE` is an answer-writing call (the synthesizer and the
 * evaluator on the served lane); `BODY` is every other call a run makes while
 * the debate is argued. The two see different ceilings over the SAME run total
 * (`costEnvelopeCeilings` in `@debateai/register`, and the attempt ceiling's
 * `attemptCeilingForPhase`), and a RUN charge records its phase
 * (`ledger.model_spend.spend_phase`, migration 0075). Both refusals keep their
 * codes: a phase changes which ceiling is compared, never what a refusal says.
 */
export type CostEnvelopePhase = "BODY" | "SERVE";

export function isCostEnvelopePhase(value: unknown): value is CostEnvelopePhase {
  return value === "BODY" || value === "SERVE";
}

/** The refusal a NEW run gets when the application's day is spent. */
export const DAILY_COST_ENVELOPE_REACHED = "DAILY_COST_ENVELOPE_REACHED" as const;

/**
 * A hosted vendor that returned an answer with no usage figures. Its cost
 * cannot be bounded, so the answer is refused rather than charged as zero.
 *
 * Deliberately NOT task 12's `SUPPORT_MODEL_COST_UNREPORTED`: that code belongs
 * to the support chat's own accounting on `support` rows, and the two surfaces
 * refuse separately so an operator reading a log can tell which one spoke.
 */
export const PROVIDER_USAGE_UNREPORTED = "PROVIDER_USAGE_UNREPORTED" as const;

/**
 * A charge that could not be computed exactly. Round 2, Critical B: it is a
 * TYPED refusal because it is raised inside the gateway's attempt loop, which
 * retries anything it cannot recognise — and a retry of a charge failure is a
 * second billed call for the same unanswerable question.
 */
export const COST_ENVELOPE_CHARGE_UNREPRESENTABLE =
  "COST_ENVELOPE_CHARGE_UNREPRESENTABLE" as const;

/**
 * The largest usage count this engine will BILL, and the same bound the
 * gateway's strict usage schema applies (`MAX_USAGE_COUNTER` in
 * `@debateai/providers`; `tests/unit/v28-cost-envelope.test.ts` pins the two
 * literals equal, because the two packages cannot import each other).
 *
 * Round 2, Critical A: without it, "readable" meant any non-negative integer,
 * so a vendor answering `prompt_tokens: 2**31` — one count above the schema's
 * own bound — was charged 2 147 483 648 micro-units against a call admitted at
 * a few hundred. One malformed response exhausted the day. A count above this
 * bound is UNREADABLE, and an unreadable count falls back to the projection.
 */
export const MAX_REPORTED_USAGE_COUNTER = 2 ** 31 - 1;

/**
 * How many bytes of a serialised request packet are assumed to be ONE token
 * when a call's maximum charge is projected BEFORE it is made.
 *
 * Vendor usage is only known after the response, so "refuse the call that WOULD
 * cross" is decided on the sum so far plus this call's configured maximum. Real
 * tokenizers average about 3.5-4 bytes per token for English and about 2.5 for
 * Romanian written with its diacritics; two is below both, so the projection
 * carries a healthy margin over the input it can see.
 *
 * A MARGIN, NOT A GUARANTEE — and the difference matters, so it is written down
 * rather than implied. At least three things can make a call cost more than this
 * projection bounds:
 *
 *  · CHAT-TEMPLATE TOKENS. Vendors wrap messages in their own role scaffolding
 *    and system preamble before tokenizing; those tokens are billed and are not
 *    in the bytes this sees.
 *  · REASONING TOKENS. A thinking model bills tokens it generates before the
 *    answer, and several vendors do not count them against `max_tokens`, so the
 *    output side can exceed the bound this projects from.
 *  · PREMIUM INPUT CLASSES. Cached-write, long-context and image or audio input
 *    are priced above the flat per-token rate configured with the target, so the
 *    same token count can cost more than the price used here.
 *
 * The consequence is bounded and worth stating: the envelope can be crossed by
 * at most the shortfall of ONE call, because the next projection is taken
 * against the real spend the vendor then reported. It is a ceiling with a last
 * step over it, not a ceiling that can be walked past.
 */
export const PROJECTED_INPUT_BYTES_PER_TOKEN = 2 as const;

/**
 * A provider target's price, as configured with the target itself (V-28: "each
 * provider target carries its price for input and output tokens"). Integers, in
 * micro-units per MILLION tokens — the unit every vendor publishes.
 */
export interface ProviderTargetPrice {
  readonly inputMicrosPerMillionTokens: number;
  readonly outputMicrosPerMillionTokens: number;
  /**
   * Owner answer F4 (2026-10-30): "count them at the real price". A vendor whose bill depends on the prompt cache and
   * on the prompt's size (Anthropic: Claude Haiku 5.5; OpenAI: GPT-6 Luna) carries its real prices here, and a charge is
   * then the vendor's own bill: plain input, 5-minute and 1-hour cache writes and cache reads each at their own price, at
   * the step the whole prompt reaches. Absent: every prompt token at `inputMicrosPerMillionTokens`, as before (DeepInfra).
   */
  readonly vendorPrices?: ProviderVendorPrices;
  /**
   * The member of the reply's `usage` block in which the vendor states what it billed for the call, in US dollars
   * (DeepInfra: `estimated_cost`, NanoGPT: `cost`). Present: a settled charge is that figure, never above the
   * list-price figure (`settledChargeForUsage`). Absent: the list-price figure. Admission and reservations ignore it.
   */
  readonly reportedCostMember?: ReportedCostMember;
}

/** Where a vendor's reply states the call's own cost. */
export type ReportedCostMember = "estimated_cost" | "cost";

/** The cache prices of one prompt-size step, in micro-units per million tokens. */
export interface ProviderCachePrices {
  /** A 5-minute cache write: 1.25x the step's input price on Anthropic. */
  readonly cacheWriteMicrosPerMillionTokens: number;
  /** A 1-hour cache write: 2x the step's input price. */
  readonly cacheWriteOneHourMicrosPerMillionTokens: number;
  /** A cache read (a hit, which also refreshes the entry): 0.1x the step's input price. */
  readonly cacheReadMicrosPerMillionTokens: number;
}

/**
 * A vendor's real prices: the target's own input and output prices with `lower`'s cache prices up to
 * `upper.abovePromptTokens` prompt tokens, and every price at `upper` above that. The prompt counts ALL its input
 * tokens, cache reads and writes included (Anthropic's pricing page, "Long context pricing").
 *
 * `lower` may name its own plain input and output prices, for a target whose own prices are hold prices above the
 * vendor's plain ones (OpenAI's GPT-6 Luna: its input price is the cache-write price, which no input token passes).
 * `capAtList`: the charge never passes the list-price figure, every prompt token at the target's own input price and
 * every output token at its own output price (`settledChargeForUsage`), as a vendor's own stated cost never does.
 */
export interface ProviderVendorPrices {
  readonly lower: ProviderCachePrices & Readonly<{ inputMicrosPerMillionTokens?: number; outputMicrosPerMillionTokens?: number }>;
  readonly upper?: ProviderCachePrices & Readonly<{
    abovePromptTokens: number;
    inputMicrosPerMillionTokens: number;
    outputMicrosPerMillionTokens: number;
  }>;
  readonly capAtList?: true;
}

/** Vendor-reported token counts, already separated into the two priced sides. */
export interface ReportedUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  /**
   * F4: the parts of `promptTokens` the vendor wrote to or read from its prompt cache, when it said so. Only a price
   * with `vendorPrices` reads them. `cacheWriteOneHourTokens` is the 1-hour part of the writes; when a write is
   * reported without that split, every write is charged at the 1-hour price, so a charge never undercounts.
   */
  readonly cacheWriteTokens?: number;
  readonly cacheWriteOneHourTokens?: number;
  readonly cacheReadTokens?: number;
  /**
   * F4: `promptTokens` is the projection's guess (the vendor's count could not be read; `chargeableUsage`), not the
   * vendor's figure. Bytes over two say nothing of the real prompt's size, so a guess never picks the upper price step
   * and the fallback stays within what the call was admitted at. Not enumerable: the usage reads as its counts alone.
   */
  readonly promptFromProjection?: true;
}

const TOKENS_PER_MILLION = 1_000_000n;

function assertCountedInteger(value: unknown, code: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new TypeError(code);
  }
  return value;
}

/**
 * `ceil(count * pricePerMillion / 1e6)`, computed in BigInt and only then
 * narrowed. The plain-number product of a bounded usage counter (2^31-1) and a
 * high price passes 2^53, where a `number` silently stops being exact; the
 * BigInt path keeps every digit and the narrowing REFUSES rather than rounds if
 * the result could not be represented.
 */
function ceilDivToMicros(count: number, pricePerMillion: number): number {
  const product = BigInt(count) * BigInt(pricePerMillion);
  const micros = (product + TOKENS_PER_MILLION - 1n) / TOKENS_PER_MILLION;
  const narrowed = Number(micros);
  /**
   * Round 2, Critical B — TYPED, not a bare `TypeError`. This throw happens
   * INSIDE the gateway's attempt loop, and that loop decides whether to retry by
   * asking `error instanceof TypedDomainError`. An untyped failure here was
   * therefore retried: three billed calls, no ledger row — the exact bug the
   * charge was moved to fix. The code is already in both roots' KNOWN_DOMAIN_CODES.
   */
  if (!Number.isSafeInteger(narrowed)) {
    throw new TypedDomainError(
      COST_ENVELOPE_CHARGE_UNREPRESENTABLE,
      "A charge this large cannot be represented exactly in micro-units"
    );
  }
  return narrowed;
}

function assertPrice(price: ProviderTargetPrice): void {
  assertCountedInteger(price?.inputMicrosPerMillionTokens, "COST_ENVELOPE_PRICE_INVALID");
  assertCountedInteger(price?.outputMicrosPerMillionTokens, "COST_ENVELOPE_PRICE_INVALID");
  const vendor = price.vendorPrices;
  if (vendor === undefined) return;
  for (const step of [vendor.lower, ...(vendor.upper === undefined ? [] : [vendor.upper])]) {
    assertCountedInteger(step?.cacheWriteMicrosPerMillionTokens, "COST_ENVELOPE_PRICE_INVALID");
    assertCountedInteger(step?.cacheWriteOneHourMicrosPerMillionTokens, "COST_ENVELOPE_PRICE_INVALID");
    assertCountedInteger(step?.cacheReadMicrosPerMillionTokens, "COST_ENVELOPE_PRICE_INVALID");
  }
  if (vendor.lower.inputMicrosPerMillionTokens !== undefined) {
    assertCountedInteger(vendor.lower.inputMicrosPerMillionTokens, "COST_ENVELOPE_PRICE_INVALID");
  }
  if (vendor.lower.outputMicrosPerMillionTokens !== undefined) {
    assertCountedInteger(vendor.lower.outputMicrosPerMillionTokens, "COST_ENVELOPE_PRICE_INVALID");
  }
  if (vendor.upper !== undefined) {
    assertCountedInteger(vendor.upper.abovePromptTokens, "COST_ENVELOPE_PRICE_INVALID");
    assertCountedInteger(vendor.upper.inputMicrosPerMillionTokens, "COST_ENVELOPE_PRICE_INVALID");
    assertCountedInteger(vendor.upper.outputMicrosPerMillionTokens, "COST_ENVELOPE_PRICE_INVALID");
  }
}

/**
 * F4: the step a prompt of `promptTokens` is billed at — the upper one when the prompt is above its line (every input
 * token counted, cached or not), else the lower step's cache prices with its own plain prices where it names them and
 * the target's own prices where it does not.
 */
function vendorStepFor(price: ProviderTargetPrice, vendor: ProviderVendorPrices, usage: ReportedUsage):
  ProviderCachePrices & Readonly<{ inputMicrosPerMillionTokens: number; outputMicrosPerMillionTokens: number }> {
  return vendor.upper !== undefined && usage.promptFromProjection !== true && usage.promptTokens > vendor.upper.abovePromptTokens
    ? vendor.upper
    : { ...vendor.lower, inputMicrosPerMillionTokens: vendor.lower.inputMicrosPerMillionTokens ?? price.inputMicrosPerMillionTokens,
        outputMicrosPerMillionTokens: vendor.lower.outputMicrosPerMillionTokens ?? price.outputMicrosPerMillionTokens };
}

/**
 * What one COMPLETED call cost: vendor-reported tokens times the target's
 * configured price. This is the number that is added to the run's and the day's
 * running totals, and the only one that is.
 */
export function chargeMicrosForUsage(
  price: ProviderTargetPrice,
  usage: ReportedUsage
): number {
  assertPrice(price);
  const promptTokens = assertCountedInteger(usage?.promptTokens, "COST_ENVELOPE_USAGE_INVALID");
  const completionTokens = assertCountedInteger(
    usage?.completionTokens, "COST_ENVELOPE_USAGE_INVALID"
  );
  const vendor = price.vendorPrices;
  if (vendor === undefined) {
    return ceilDivToMicros(promptTokens, price.inputMicrosPerMillionTokens)
      + ceilDivToMicros(completionTokens, price.outputMicrosPerMillionTokens);
  }
  // F4: the vendor's own bill. Each kind of input token at its own price, at the step the whole prompt reaches.
  const write = usage.cacheWriteTokens === undefined ? 0 : assertCountedInteger(usage.cacheWriteTokens, "COST_ENVELOPE_USAGE_INVALID");
  const read = usage.cacheReadTokens === undefined ? 0 : assertCountedInteger(usage.cacheReadTokens, "COST_ENVELOPE_USAGE_INVALID");
  const hour = usage.cacheWriteOneHourTokens === undefined ? write
    : assertCountedInteger(usage.cacheWriteOneHourTokens, "COST_ENVELOPE_USAGE_INVALID");
  if (write + read > promptTokens || hour > write) throw new TypeError("COST_ENVELOPE_USAGE_INVALID");
  const step = vendorStepFor(price, vendor, usage);
  return ceilDivToMicros(promptTokens - write - read, step.inputMicrosPerMillionTokens)
    + ceilDivToMicros(write - hour, step.cacheWriteMicrosPerMillionTokens)
    + ceilDivToMicros(hour, step.cacheWriteOneHourMicrosPerMillionTokens)
    + ceilDivToMicros(read, step.cacheReadMicrosPerMillionTokens)
    + ceilDivToMicros(completionTokens, step.outputMicrosPerMillionTokens);
}

/**
 * Where a settled charge came from:
 *  · VENDOR_FIGURE: the vendor's own cost figure for the call.
 *  · VENDOR_PRICES: the vendor's own price steps over its token counts (a vendor that states no cost but bills its
 *    cache apart, `vendorPrices`).
 *  · LIST_PRICE: the target's list prices; the vendor states no cost.
 *  · LIST_FALLBACK: the vendor should have stated a cost and the figure could not be used (`fallback` says why), so
 *    the call is charged at its list price.
 */
export type ChargeBasis = "VENDOR_FIGURE" | "VENDOR_PRICES" | "LIST_PRICE" | "LIST_FALLBACK";

/** Why a vendor's cost figure was not used. */
export type VendorFigureFallback = "MISSING" | "UNREADABLE" | "ZERO" | "NEGATIVE" | "ABOVE_LIST" | "USAGE_MALFORMED";

export interface SettledCharge {
  /** What the call is charged, in micro-units. Never above `listMicros`. */
  readonly chargeMicros: number;
  /** `chargeMicrosForUsage` of the same call: the list-price figure. */
  readonly listMicros: number;
  readonly basis: ChargeBasis;
  readonly fallback?: VendorFigureFallback;
}

/** Longest decimal text read as a cost figure; a real one is about a dozen characters. */
const VENDOR_FIGURE_MAX_CHARS = 48;
const VENDOR_FIGURE_TEXT = /^(-?)(\d{1,24})(?:\.(\d{1,30}))?(?:[eE]([-+]?\d{1,3}))?$/u;
/** A figure whose decimal scale is further out than this is no plausible cost of one call. */
const VENDOR_FIGURE_SHIFT_MAX = 64;

/**
 * A cost figure in US dollars (a JSON number, or the decimal text DeepInfra sends) as whole micro-units, rounded UP.
 * The text is read digit by digit, so `0.000123` is exactly 123 micro-units and no float rounding is involved.
 */
export function vendorFigureMicros(value: unknown): number | Exclude<VendorFigureFallback, "ABOVE_LIST" | "USAGE_MALFORMED"> {
  if (value === undefined || value === null) return "MISSING";
  let text: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "UNREADABLE";
    text = String(value);
  } else if (typeof value === "string") {
    text = value.trim();
  } else {
    return "UNREADABLE";
  }
  if (text.length === 0 || text.length > VENDOR_FIGURE_MAX_CHARS) return "UNREADABLE";
  const match = VENDOR_FIGURE_TEXT.exec(text);
  if (match === null) return "UNREADABLE";
  const [, sign, whole, fraction = "", exponent = "0"] = match;
  const digits = BigInt(`${whole}${fraction}`);
  if (digits === 0n) return "ZERO";
  if (sign === "-") return "NEGATIVE";
  // value = digits x 10^(exponent - fraction digits) dollars, so micro-units = digits x 10^(that + 6).
  const shift = Number(exponent) - fraction.length + 6;
  if (Math.abs(shift) > VENDOR_FIGURE_SHIFT_MAX) return "UNREADABLE";
  const micros = shift >= 0
    ? digits * 10n ** BigInt(shift)
    : (digits + 10n ** BigInt(-shift) - 1n) / 10n ** BigInt(-shift);
  return micros > BigInt(Number.MAX_SAFE_INTEGER) ? "UNREADABLE" : Number(micros);
}

/**
 * What one completed call is charged: the vendor's own cost figure when the target names where the reply states it
 * (`reportedCostMember`) and that figure is a positive amount no larger than the list-price figure; otherwise the
 * list-price figure (`chargeMicrosForUsage`), marked LIST_FALLBACK with the reason when a figure was expected. A
 * reply whose usage block carries a count that cannot be read is charged at the list-price figure too: nothing in a
 * block whose numbers are wrong is taken as the bill. `rawUsage` is the usage block exactly as the vendor sent it.
 */
export function settledChargeForUsage(price: ProviderTargetPrice, usage: ReportedUsage, rawUsage: unknown): SettledCharge {
  if (price.vendorPrices?.capAtList === true) return settledAtCappedVendorPrices(price, usage, rawUsage);
  const listMicros = chargeMicrosForUsage(price, usage);
  const member = price.reportedCostMember;
  if (member === undefined) {
    return Object.freeze({ chargeMicros: listMicros, listMicros,
      basis: price.vendorPrices === undefined ? "LIST_PRICE" as const : "VENDOR_PRICES" as const });
  }
  const fallback = (reason: VendorFigureFallback): SettledCharge =>
    Object.freeze({ chargeMicros: listMicros, listMicros, basis: "LIST_FALLBACK" as const, fallback: reason });
  if (readUsageCounters(rawUsage).malformed) return fallback("USAGE_MALFORMED");
  const figure = vendorFigureMicros((rawUsage as Readonly<Record<string, unknown>>)[member]);
  if (typeof figure !== "number") return fallback(figure);
  if (figure > listMicros) return fallback("ABOVE_LIST");
  return Object.freeze({ chargeMicros: figure, listMicros, basis: "VENDOR_FIGURE" as const });
}

/**
 * A vendor that states no cost but whose prices are capped at the list (`ProviderVendorPrices.capAtList`, OpenAI): the call
 * at the vendor's own steps, its cache parts as its reply names them (`openAiSpelledCacheParts`), never above the list-price
 * figure (every prompt token at the target's input price, every output token at its output price). A figure above that
 * list, which only the upper step can give, or a usage block whose counts cannot be read, is charged the list-price
 * figure, marked as the fallback with the reason, as a vendor's stated figure would be.
 */
function settledAtCappedVendorPrices(price: ProviderTargetPrice, usage: ReportedUsage, rawUsage: unknown): SettledCharge {
  const listMicros = chargeMicrosForUsage({ inputMicrosPerMillionTokens: price.inputMicrosPerMillionTokens,
    outputMicrosPerMillionTokens: price.outputMicrosPerMillionTokens }, usage);
  const fallback = (reason: VendorFigureFallback): SettledCharge =>
    Object.freeze({ chargeMicros: listMicros, listMicros, basis: "LIST_FALLBACK" as const, fallback: reason });
  if (readUsageCounters(rawUsage).malformed) return fallback("USAGE_MALFORMED");
  const named = usage.cacheWriteTokens !== undefined || usage.cacheReadTokens !== undefined || usage.promptFromProjection === true;
  const vendorMicros = chargeMicrosForUsage(price, named ? usage : { ...usage, ...openAiSpelledCacheParts(rawUsage, usage.promptTokens) });
  if (vendorMicros > listMicros) return fallback("ABOVE_LIST");
  return Object.freeze({ chargeMicros: vendorMicros, listMicros, basis: "VENDOR_PRICES" as const });
}

/**
 * The cache parts of a read prompt count as OpenAI's Chat Completions reply names them: `prompt_tokens_details.cache_write_tokens`
 * (written to the cache) and `prompt_tokens_details.cached_tokens` (read back), both parts of `prompt_tokens`. None named:
 * nothing (every prompt token at the plain input price). Named but unreadable, or more than the prompt holds: every prompt
 * token as a cache write, the dearest input price there is, so an unreadable split never makes a call cheaper than the
 * vendor billed (cacheParts' rule for the engine's own members).
 */
function openAiSpelledCacheParts(rawUsage: unknown, promptTokens: number): Pick<ReportedUsage, "cacheWriteTokens" | "cacheReadTokens"> {
  const details = typeof rawUsage === "object" && rawUsage !== null && !Array.isArray(rawUsage)
    ? (rawUsage as Readonly<Record<string, unknown>>).prompt_tokens_details : undefined;
  if (typeof details !== "object" || details === null || Array.isArray(details)) return {};
  const row = details as Readonly<Record<string, unknown>>;
  const [write, read] = [row.cache_write_tokens, row.cached_tokens];
  if (write === undefined && read === undefined) return {};
  const readable = (value: unknown): value is number | undefined => value === undefined
    || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_REPORTED_USAGE_COUNTER);
  if (readable(write) && readable(read) && (write ?? 0) + (read ?? 0) <= promptTokens) {
    return { ...(write === undefined ? {} : { cacheWriteTokens: write }), ...(read === undefined ? {} : { cacheReadTokens: read }) };
  }
  return { cacheWriteTokens: promptTokens };
}

/**
 * The MOST one call can cost, computed from what is known before it is sent:
 * the exact bytes of the request body, converted to tokens at the conservative
 * floor above, and the attempt's own `max_tokens` bound for the answer.
 *
 * A length retry raises `max_tokens` (W10/2), so the projection rises with it
 * and a retry that would cross is refused as readily as a first attempt.
 */
export function projectedCallCeilingMicros(
  price: ProviderTargetPrice,
  bound: Readonly<{ requestBytes: number; completionTokenCeiling: number }>
): number {
  assertPrice(price);
  const requestBytes = assertCountedInteger(bound?.requestBytes, "COST_ENVELOPE_PROJECTION_INVALID");
  const completionTokenCeiling = assertCountedInteger(
    bound?.completionTokenCeiling, "COST_ENVELOPE_PROJECTION_INVALID"
  );
  const projectedPromptTokens = Math.ceil(requestBytes / PROJECTED_INPUT_BYTES_PER_TOKEN);
  // F4: `vendorPrices` changes the CHARGE only. The projection keeps the target's plain prices. Its two bytes per token
  // over-count a real prompt (Haiku reads 2.3-3.2 bytes a token) by 1.15x-1.6x, about what a 5-minute write's 1.25x
  // costs on the marked part, and the upper step would wrongly price a 236 KiB story request (about 81,000 real tokens)
  // at five times its bill. So a prompt that really is over the step can be charged more than this projected: the one
  // call's shortfall PROJECTED_INPUT_BYTES_PER_TOKEN states.
  return ceilDivToMicros(projectedPromptTokens, price.inputMicrosPerMillionTokens)
    + ceilDivToMicros(completionTokenCeiling, price.outputMicrosPerMillionTokens);
}

/**
 * NV-50 (security audit run 3): the same maximum as token counts, for an attempt that was sent and never answered with
 * a usage block (`recordUnanswered`). `chargeMicrosForUsage(price, projectedCallUsage(bound))` equals
 * `projectedCallCeilingMicros(price, bound)`: the same rounding, so the charge is exactly what admission projected.
 */
export function projectedCallUsage(
  bound: Readonly<{ requestBytes: number; completionTokenCeiling: number }>
): ReportedUsage {
  const requestBytes = assertCountedInteger(bound?.requestBytes, "COST_ENVELOPE_PROJECTION_INVALID");
  const completionTokenCeiling = assertCountedInteger(
    bound?.completionTokenCeiling, "COST_ENVELOPE_PROJECTION_INVALID"
  );
  return Object.freeze({
    promptTokens: Math.ceil(requestBytes / PROJECTED_INPUT_BYTES_PER_TOKEN),
    completionTokens: completionTokenCeiling
  });
}

export type RunCostEnvelopeDecision =
  | Readonly<{
      kind: "WITHIN";
      spentMicros: number;
      projectedMicros: number;
      ceilingMicros: number;
    }>
  | Readonly<{
      kind: "WOULD_CROSS";
      spentMicros: number;
      projectedMicros: number;
      ceilingMicros: number;
    }>;

/**
 * THE PER-RUN RULE, decided BEFORE the call: may this run spend up to
 * `projectedMicros` more?
 *
 * `<=` and not `<`: a run that lands exactly on its ceiling has spent what it
 * was allowed and nothing more, which is the same boundary J28 settled for the
 * attempt ceiling. The refusal belongs to the call that would take it PAST.
 */
export function decideRunCostEnvelope(input: Readonly<{
  spentMicros: number;
  projectedMicros: number;
  ceilingMicros: number;
}>): RunCostEnvelopeDecision {
  const spentMicros = assertCountedInteger(input?.spentMicros, "COST_ENVELOPE_SPEND_INVALID");
  const projectedMicros = assertCountedInteger(
    input?.projectedMicros, "COST_ENVELOPE_PROJECTION_INVALID"
  );
  const ceilingMicros = assertCountedInteger(input?.ceilingMicros, "COST_ENVELOPE_CEILING_INVALID");
  return Object.freeze({
    kind: spentMicros + projectedMicros <= ceilingMicros ? "WITHIN" : "WOULD_CROSS",
    spentMicros,
    projectedMicros,
    ceilingMicros
  });
}

/**
 * THE REAL-SPEND RULE of the end-of-debate ceilings: the story's, a dig's rewrite and climb, and the report family's (the
 * plans' reserves). A limit there is a guard against a runaway, never a cut of normal work, so it is measured the way the
 * person's month wall is (`decideMonthWall`, ./room.ts), not on the next call's worst case:
 *  - a call is admitted while what the envelope has REALLY been charged (its answered calls, at what the vendor took) is
 *    below its ceiling;
 *  - the runaway guard: that real spend, plus what was booked for its tries that were sent and never answered, plus what was
 *    projected for its calls now in flight (this one included), may not pass the ceiling plus
 *    `REAL_SPEND_IN_FLIGHT_ROOM_CEILINGS` more ceilings.
 * The guard bounds what was really charged plus what was projected for the calls still running, not what those calls will
 * be charged: a call the vendor charges above its projection (a prompt-cache write is priced above plain input, for one)
 * takes the envelope past twice its ceiling by that call's shortfall.
 * A try that timed out is booked at the projection it was admitted at because nothing smaller is known, but the vendor may have taken nothing,
 * or bills it once more when a later send of the same bytes takes the answer the gate kept: counting it as real spend would
 * end a paid step on our own arithmetic, so it counts only in the guard, which still stops a loop of timeouts.
 * The per-debate ceilings keep `decideRunCostEnvelope`: real spend plus the next call's worst case.
 */
export const REAL_SPEND_IN_FLIGHT_ROOM_CEILINGS = 1 as const;

/** Why the real-spend rule refused: the real spend reached the ceiling, or the calls in flight would pass the guard. */
export type RealSpendRefusalReason = "REAL_SPEND_REACHED" | "RUNAWAY_GUARD";

export type RealSpendEnvelopeDecision =
  | Readonly<{ kind: "WITHIN"; spentMicros: number; unansweredMicros: number; inFlightMicros: number; projectedMicros: number;
      ceilingMicros: number }>
  | Readonly<{ kind: "WOULD_CROSS"; reason: RealSpendRefusalReason; spentMicros: number; unansweredMicros: number;
      inFlightMicros: number; projectedMicros: number; ceilingMicros: number }>;

export function decideRealSpendEnvelope(input: Readonly<{
  /** What the envelope's answered calls were really charged. */
  spentMicros: number;
  /** The worst cases booked for the envelope's tries that were sent and never answered; counted in the guard only. */
  unansweredMicros: number;
  /** The most the envelope's OTHER calls now in flight could cost; 0 when none. */
  inFlightMicros: number;
  projectedMicros: number;
  ceilingMicros: number;
}>): RealSpendEnvelopeDecision {
  const spentMicros = assertCountedInteger(input?.spentMicros, "COST_ENVELOPE_SPEND_INVALID");
  const unansweredMicros = assertCountedInteger(input?.unansweredMicros, "COST_ENVELOPE_SPEND_INVALID");
  const inFlightMicros = assertCountedInteger(input?.inFlightMicros, "COST_ENVELOPE_PROJECTION_INVALID");
  const projectedMicros = assertCountedInteger(input?.projectedMicros, "COST_ENVELOPE_PROJECTION_INVALID");
  const ceilingMicros = assertCountedInteger(input?.ceilingMicros, "COST_ENVELOPE_CEILING_INVALID");
  if (ceilingMicros < 1) throw new TypeError("COST_ENVELOPE_CEILING_INVALID");
  // The month wall's own rule: its "reached" test reads `spentMicros` alone, its tolerance adds what is passed as in flight.
  const wall = decideMonthWall({ spentMicros, inFlightMicros: unansweredMicros + inFlightMicros, projectedMicros,
    limitMicros: ceilingMicros, toleranceMicros: ceilingMicros * REAL_SPEND_IN_FLIGHT_ROOM_CEILINGS });
  const facts = { spentMicros, unansweredMicros, inFlightMicros, projectedMicros, ceilingMicros };
  if (wall === "WITHIN") return Object.freeze({ kind: "WITHIN" as const, ...facts });
  return Object.freeze({ kind: "WOULD_CROSS" as const,
    reason: spentMicros >= ceilingMicros ? "REAL_SPEND_REACHED" as const : "RUNAWAY_GUARD" as const, ...facts });
}

/** The team alarm a refusal by the real-spend rule writes (its facts: codes, ids and our own cost in micros). */
export const END_STEP_CEILING_REFUSED = "END_STEP_CEILING_REFUSED" as const;

export type DailyCostEnvelopeDecision =
  | Readonly<{ kind: "WITHIN"; spentMicrosToday: number; ceilingMicros: number }>
  | Readonly<{ kind: "REACHED"; spentMicrosToday: number; ceilingMicros: number }>;

/**
 * THE DAILY RULE, decided when a NEW run is asked for. V-28(2): "when reached,
 * no new run starts until the next day; running ones finish."
 *
 * `>=` and not `>`, unlike the per-run rule above, and the difference is the
 * ruling's own word REACHED: this gate is not asked "does one more call fit"
 * (nothing here knows what the next run will cost) but "has the day's ceiling
 * been reached". A run already under way is never consulted, so it finishes and
 * keeps everything it has paid for.
 */
export function decideDailyCostEnvelope(input: Readonly<{
  spentMicrosToday: number;
  ceilingMicros: number;
}>): DailyCostEnvelopeDecision {
  const spentMicrosToday = assertCountedInteger(
    input?.spentMicrosToday, "COST_ENVELOPE_SPEND_INVALID"
  );
  const ceilingMicros = assertCountedInteger(input?.ceilingMicros, "COST_ENVELOPE_CEILING_INVALID");
  return Object.freeze({
    kind: spentMicrosToday >= ceilingMicros ? "REACHED" : "WITHIN",
    spentMicrosToday,
    ceilingMicros
  });
}

/**
 * The vendor's usage block, reduced to the two figures a charge needs.
 *
 * `null` means THE VENDOR REPORTED NOTHING THIS CAN BILL — absent, null, empty,
 * or carrying only `total_tokens`. The last case is deliberate: input and output
 * are priced differently (typically 5x apart), so a single total cannot be
 * turned into money without inventing the split, and inventing it is exactly
 * the silent repair constraint 6 forbids.
 *
 * A block with one of the two sides present is BILLABLE, with the absent side
 * read as zero: a vendor that reports `prompt_tokens` and no completion count
 * has told the truth about part of the call, and charging the part it reported
 * is nearer the truth than charging nothing.
 */
export function readReportedUsage(usage: unknown): ReportedUsage | null {
  const parts = readUsageCounters(usage);
  const prompt = typeof parts.promptTokens === "number" ? parts.promptTokens : null;
  const completion = typeof parts.completionTokens === "number" ? parts.completionTokens : null;
  if (prompt === null && completion === null) return null;
  return Object.freeze({ promptTokens: prompt ?? 0, completionTokens: completion ?? 0 });
}

/**
 * What one side of a usage block says: a count this can bill, a member that is
 * not there at all, or one that is there and cannot be read.
 *
 * The three are NOT the same fact and round 2 turns on the difference: an
 * ABSENT side is a vendor telling the truth about the part it reported, and a
 * MALFORMED one is a vendor whose numbers cannot be trusted at all.
 */
export type UsageCounterRead = number | "ABSENT" | "MALFORMED";

/**
 * The usage block read member by member.
 *
 * `malformed` is true when ANY of the four bounded members is present and
 * unreadable — including `total_tokens` and `x_cost_usd`, which are never
 * charged but do say whether this vendor's block can be trusted — or when the
 * block is not an object at all. A member the schema STRIPS (a vendor's own
 * `prompt_tokens_details`) is not malformed: that is C-I1's whole point.
 *
 * "Readable" is bounded by `MAX_REPORTED_USAGE_COUNTER` and by
 * `Number.isSafeInteger`, so nothing here can hand the charge a count the
 * strict schema would have refused, and nothing can reach `BigInt` arithmetic
 * that cannot come back (round 2, Criticals A and B).
 */
export function readUsageCounters(usage: unknown): Readonly<{
  promptTokens: UsageCounterRead;
  completionTokens: UsageCounterRead;
  malformed: boolean;
}> {
  if (typeof usage !== "object" || usage === null || Array.isArray(usage)) {
    return Object.freeze({
      promptTokens: "MALFORMED", completionTokens: "MALFORMED", malformed: true
    });
  }
  const row = usage as Readonly<Record<string, unknown>>;
  const counted = (value: unknown): UsageCounterRead => {
    if (value === undefined) return "ABSENT";
    return typeof value === "number" && Number.isSafeInteger(value)
      && value >= 0 && value <= MAX_REPORTED_USAGE_COUNTER
      ? value
      : "MALFORMED";
  };
  const promptTokens = counted(row.prompt_tokens);
  const completionTokens = counted(row.completion_tokens);
  const cost = row.x_cost_usd;
  const costMalformed = cost !== undefined
    && !(typeof cost === "number" && Number.isFinite(cost) && cost >= 0);
  return Object.freeze({
    promptTokens,
    completionTokens,
    malformed: promptTokens === "MALFORMED"
      || completionTokens === "MALFORMED"
      || counted(row.total_tokens) === "MALFORMED"
      || costMalformed
  });
}

/**
 * WHAT A BILLED CALL IS CHARGED WHEN ITS COUNTS CANNOT BE READ.
 *
 * `readReportedUsage` answers "what did the vendor tell us". This answers "what
 * do we charge for a call that has already been paid for", and the answer turns
 * on the difference between a side that is ABSENT and one that is MALFORMED
 * (round 2, Important — round 1 treated both as absent and charged the
 * projection for both):
 *
 *  · READABLE  → the vendor's own count, exactly as before. It may exceed the
 *    projection, because the projection is a margin and not a guarantee (see
 *    PROJECTED_INPUT_BYTES_PER_TOKEN); that is the vendor's invoice.
 *  · ABSENT, in an otherwise WELL-FORMED block → ZERO. The vendor told the
 *    truth about the side it reported, and the ledger stays honest to the
 *    invoice for the side it did not.
 *  · MALFORMED → this side's share of the projection. The strict parse refuses
 *    the answer and the engine throws it away, but the vendor billed for it, so
 *    the ledger must show something and the only defensible figure left is the
 *    maximum the engine itself projected BEFORE the call. A FALLBACK charge can
 *    therefore never exceed what `assertCallAllowed` admitted this attempt
 *    against, which is the property Critical A was about.
 *  · ABSENT, in a block that carries a malformed member anywhere → the
 *    projection too. Nothing in a block whose numbers are wrong can be read as
 *    "the vendor says zero".
 *
 * `null` — nothing is charged — for the two cases where the vendor said nothing
 * this can bill and said it CLEANLY: no `usage` member at all (or an explicit
 * null), and a well-formed block with neither priced side readable (`{}`, or
 * one carrying only a total). A charge there would fabricate spend for a local
 * relay that costs nothing, and hosted refuses such an answer anyway
 * (`PROVIDER_USAGE_UNREPORTED`).
 */
export function chargeableUsage(
  usage: unknown,
  projection: Readonly<{ requestBytes: number; completionTokenCeiling: number }>
): ReportedUsage | null {
  if (usage === undefined || usage === null) return null;
  const requestBytes = assertCountedInteger(
    projection?.requestBytes, "COST_ENVELOPE_PROJECTION_INVALID"
  );
  const completionTokenCeiling = assertCountedInteger(
    projection?.completionTokenCeiling, "COST_ENVELOPE_PROJECTION_INVALID"
  );
  const parts = readUsageCounters(usage);
  const readable = typeof parts.promptTokens === "number"
    || typeof parts.completionTokens === "number";
  if (!readable && !parts.malformed) return null;
  const side = (read: UsageCounterRead, projected: number): number => {
    if (typeof read === "number") return read;
    // An absent side is zero only while the rest of the block can be trusted.
    return read === "MALFORMED" || !readable ? projected : 0;
  };
  const promptTokens = side(parts.promptTokens, Math.ceil(requestBytes / PROJECTED_INPUT_BYTES_PER_TOKEN));
  const charged: ReportedUsage = {
    promptTokens,
    completionTokens: side(parts.completionTokens, completionTokenCeiling),
    // F4: the cache parts only when the vendor's own prompt count was read (a fallback has none to split).
    ...(typeof parts.promptTokens === "number" ? cacheParts(usage, promptTokens) : {})
  };
  if (typeof parts.promptTokens !== "number") Object.defineProperty(charged, "promptFromProjection", { value: true });
  return Object.freeze(charged);
}

/**
 * F4: the cache parts of a READ prompt count, from the members the Anthropic reply carries in the engine's shape
 * (`cache_creation_input_tokens`, its 1-hour part `cache_creation_1h_input_tokens`, `cache_read_input_tokens`;
 * anthropic-messages.ts anthropicUsageAsEngineUsage). None named: nothing (every prompt token at the plain input
 * price). Named but unreadable, or more than the prompt holds: every prompt token as a 1-hour write, the dearest input
 * price there is, so an unreadable split never makes a call cheaper than the vendor billed.
 */
function cacheParts(usage: unknown, promptTokens: number): Pick<ReportedUsage, "cacheWriteTokens" | "cacheWriteOneHourTokens" | "cacheReadTokens"> {
  const row = usage as Readonly<Record<string, unknown>>;
  const names = ["cache_creation_input_tokens", "cache_creation_1h_input_tokens", "cache_read_input_tokens"] as const;
  if (names.every((name) => row[name] === undefined)) return {};
  const readable = (value: unknown): value is number | undefined => value === undefined
    || (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_REPORTED_USAGE_COUNTER);
  const [write, hour, read] = names.map((name) => row[name]);
  if (readable(write) && readable(hour) && readable(read)
    && (write ?? 0) + (read ?? 0) <= promptTokens && (hour ?? 0) <= (write ?? 0)) {
    return {
      ...(write === undefined ? {} : { cacheWriteTokens: write }),
      ...(hour === undefined ? {} : { cacheWriteOneHourTokens: hour }),
      ...(read === undefined ? {} : { cacheReadTokens: read })
    };
  }
  return { cacheWriteTokens: promptTokens, cacheWriteOneHourTokens: promptTokens };
}

/** T12-R1: the room-only refusal (`RUN_COST_ENVELOPE_ROOM_KEPT`), with the decision that included the room. */
export function runCostEnvelopeRoomKept(
  decision: Extract<RunCostEnvelopeDecision, { kind: "WOULD_CROSS" }>,
  keepRoomMicros: number
): TypedDomainError {
  return new TypedDomainError(
    RUN_COST_ENVELOPE_ROOM_KEPT,
    `The run has spent ${decision.spentMicros} of ${decision.ceilingMicros} ${COST_ENVELOPE_CURRENCY} micro-units`
      + ` and the next call would leave less than the ${keepRoomMicros} it must keep`
  );
}

/** The refusal `assertCallAllowed` raises; it is short-circuited by the gateway, never retried. */
export function runCostEnvelopeReached(
  decision: Extract<RunCostEnvelopeDecision, { kind: "WOULD_CROSS" }>
): TypedDomainError {
  return new TypedDomainError(
    RUN_COST_ENVELOPE_MONEY_REACHED,
    `The run has spent ${decision.spentMicros} of ${decision.ceilingMicros} ${COST_ENVELOPE_CURRENCY} micro-units`
      + ` and the next call could cost ${decision.projectedMicros} more`
  );
}

/**
 * Verdict story: the refusal the STORY'S own envelope raises. Its own code, not
 * RUN_COST_ENVELOPE_MONEY_REACHED, because the operator's lift is different —
 * the story's cap (`storyCostEnvelopePolicy`), never the debate's. The gateway
 * raises it from `assertCallAllowed`, outside its attempt loop, so it is never
 * retried and never recorded as an attempt. The story loop maps it to
 * STORY_ENVELOPE_EXHAUSTED. Named STORY_… on purpose: the diagnostic sweep in
 * tests/unit/api-operational-error.test.ts reads "COST_ENVELOPE_…" literals here.
 */
export const STORY_COST_ENVELOPE_REACHED = "STORY_COST_ENVELOPE_REACHED" as const;

export function storyCostEnvelopeReached(
  decision: Extract<RunCostEnvelopeDecision, { kind: "WOULD_CROSS" }>
): TypedDomainError {
  return new TypedDomainError(
    STORY_COST_ENVELOPE_REACHED,
    `The story has spent ${decision.spentMicros} of ${decision.ceilingMicros} ${COST_ENVELOPE_CURRENCY} micro-units`
      + ` and the next call could cost ${decision.projectedMicros} more`
  );
}

/**
 * The real-spend rule's refusal of a story-lane call (the story, a rewrite, a climb, a report and its kin), under the story's own
 * code so every loop that reads the story's money stop reads this one. Our own cost figures only, in micro-units.
 */
export function storyRealSpendReached(
  decision: Extract<RealSpendEnvelopeDecision, { kind: "WOULD_CROSS" }>
): TypedDomainError {
  return new TypedDomainError(
    STORY_COST_ENVELOPE_REACHED,
    decision.reason === "REAL_SPEND_REACHED"
      ? `The step has really spent ${decision.spentMicros} of its ${decision.ceilingMicros} ${COST_ENVELOPE_CURRENCY} micro-units`
      : `The step has really spent ${decision.spentMicros} of ${decision.ceilingMicros} ${COST_ENVELOPE_CURRENCY} micro-units, and its`
        + ` unanswered tries (${decision.unansweredMicros} booked at their worst case) and calls in flight could take it`
        + ` ${decision.unansweredMicros + decision.inFlightMicros + decision.projectedMicros} past that, beyond its runaway guard`
  );
}

/** The refusal a new ask gets once the application's day is spent. */
export function dailyCostEnvelopeReached(
  decision: Extract<DailyCostEnvelopeDecision, { kind: "REACHED" }>
): TypedDomainError {
  return new TypedDomainError(
    DAILY_COST_ENVELOPE_REACHED,
    `The application has spent ${decision.spentMicrosToday} of ${decision.ceilingMicros}`
      + ` ${COST_ENVELOPE_CURRENCY} micro-units today; new runs resume on the next UTC day`
  );
}

/**
 * B9 (budget spec §2.9, paid-plans spec §2.4.1) — THE REFUSAL A CALL WHILE
 * ARGUING GETS FROM ONE OF THE RUN OWNER'S ALLOWANCE WINDOWS.
 *
 * Raised by the RUN seam's shared wall before anything is sent, exactly like
 * the run's own money refusal, so a refused try costs nothing. It stops the
 * arguing (stop kind ALLOWANCE in the runner) and never fails a run: the first
 * position's own call and every answer-writing call are exempt from the wall.
 */
export const PERSON_ALLOWANCE_REACHED = "PERSON_ALLOWANCE_REACHED" as const;

/**
 * B9 — the shared wall's refusal for one scope. The site's day keeps the code
 * the day has always had (DAILY_COST_ENVELOPE_REACHED); a person's window has
 * its own. FIGURE-FREE on purpose: a person's spend is theirs, and a refusal's
 * message can travel into a failure reason, so only the scope is named.
 */
export function sharedWallReached(scope: SpendScope): TypedDomainError {
  return scope === "SITE_DAY"
    ? new TypedDomainError(
        DAILY_COST_ENVELOPE_REACHED,
        "A call while arguing would take the application's day past its finish edge"
      )
    : new TypedDomainError(
        PERSON_ALLOWANCE_REACHED,
        `A call while arguing would take the run owner's ${scope} allowance past its finish edge`
      );
}

/**
 * The money rule (owner, 31 Oct 2026): the refusal of a call at the MONTH wall of a billingPlans v4 window. Its code is
 * still PERSON_ALLOWANCE_REACHED and its message the month's own, so wherever nothing pauses the debate it stops the
 * arguing exactly as before (and the answer is still written). The runner's month-pause seam
 * (apps/runner/src/month-pause.ts) recognises it, records the pause and holds the debate's remaining planned calls until
 * the person presses Continue; `resumableAt` is the month's reset. Figure-free, as every wall refusal.
 */
export class MonthWallReachedError extends TypedDomainError {
  constructor(readonly resumableAt: Date) {
    super(PERSON_ALLOWANCE_REACHED, "A call while arguing would take the run owner's PERSON_MONTH allowance past its finish edge");
  }
}

export function isMonthWallReached(error: unknown): error is MonthWallReachedError {
  return error instanceof MonthWallReachedError;
}

/** The refusal a hosted answer gets when its vendor reported no usage figures. */
export function providerUsageUnreported(providerRef: string): TypedDomainError {
  return new TypedDomainError(
    PROVIDER_USAGE_UNREPORTED,
    `${providerRef} returned no usage figures, so the call's cost cannot be bounded`
  );
}

/**
 * The UTC day a charge belongs to, as `YYYY-MM-DD`.
 *
 * UTC and not the host's zone: the ceiling is application-wide, the API and the
 * runner can sit in different zones, and a local midnight would reset the day
 * twice (or not at all) across a daylight-saving boundary.
 */
export function costEnvelopeDay(at: Date): string {
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) {
    throw new TypeError("COST_ENVELOPE_DAY_INVALID");
  }
  return at.toISOString().slice(0, 10);
}
