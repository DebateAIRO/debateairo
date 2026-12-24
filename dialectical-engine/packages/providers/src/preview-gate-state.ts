/**
 * The preview gate's `POST /state` (read-only) and `POST /reopen`, for the Owner's "Gates" tab on the Team page.
 *
 * Plain words: `/state` says whether a spending gate is on or stopped, since when, why, today's counts, its past halts and
 * whether the website may open it again now; it names no amount of money. `/reopen` asks the gate to open itself again after
 * a halt, naming the halt it means (its time and reason): the gate checks, under its own lock, that this halt is still the
 * current one and one the website may undo, and refuses with one of its `REOPEN_*` codes otherwise. Both go over the gate's
 * own Unix socket, as `/remaining` does. An answer that is not exactly the gate's shape, and any failure to get one, is
 * PREVIEW_GATE_UNREACHABLE; a `REOPEN_*` refusal is a `PreviewGateReopenRefusal` that carries the gate's code.
 */
import { request as httpRequest } from "node:http";
import { TypedDomainError } from "@debateai/kernel";
import { PREVIEW_GATE_UNREACHABLE } from "./preview-remaining.js";

/**
 * Why the gate turned a call away before it reserved anything, in the gate's own closed list (`turned_away`, beside its
 * `error`): it is shut; it is not open (its window ended, its GO changed, or it is stopping); the day's calls are used up;
 * the day's money is used up, is held by calls on their way, or is too little for this one call; every place is taken; this
 * model rests; it does not serve this model or price; or its company was not reached several times in a row just now, so the
 * gate holds calls back while it asks the company itself (sent with the code of a full gate, so it reads as busy).
 */
export const PREVIEW_TURNED_AWAY = Object.freeze(["gate_shut", "gate_not_open", "day_calls_used", "day_money_used", "day_money_held",
  "day_money_too_little", "all_places_taken", "model_resting", "not_served", "company_not_reached"] as const);
export type PreviewTurnedAway = typeof PREVIEW_TURNED_AWAY[number];

/** Why a gate refuses a re-open from the website, in the gate's own words (the same check the gate's `/state` reports). */
export const PREVIEW_GATE_REOPEN_REFUSALS = Object.freeze(["REOPEN_NOT_OFFERED", "REOPEN_NOT_HALTED", "REOPEN_HALT_CHANGED",
  "REOPEN_REASON_NOT_ALLOWED", "REOPEN_GO_CHANGED", "REOPEN_WINDOW_ENDED", "REOPEN_DAY_LIMIT_REACHED", "REOPEN_SERVER_STOPPING"] as const);
export type PreviewGateReopenRefusalCode = typeof PREVIEW_GATE_REOPEN_REFUSALS[number];
/** The gate's day counts, by the gate's own names. */
export const PREVIEW_GATE_STATE_COUNTS = Object.freeze(["today_posts", "max_paid_posts_per_day", "today_booked_max", "today_unbilled_releases",
  "today_uncertain", "today_refused_or_lost", "today_undelivered", "undelivered_streak", "today_vendor_cost_unreported",
  "vendor_cost_unreported_streak", "unsent_streak", "in_flight"] as const);
export type PreviewGateStateCount = typeof PREVIEW_GATE_STATE_COUNTS[number];

/** The call the current halt names, when the gate gives it; a fact the gate left out is null. */
export type PreviewGateHaltEntry = Readonly<{
  model: string | null;
  entryState: string | null;
  entryReason: string | null;
  httpStatus: number | null;
  invalidReason: string | null;
  elapsedSeconds: number | null;
  reservedAt: string | null;
}>;

/** What came of the gate's last trial call for its current halt. */
export const PREVIEW_GATE_TRIAL_RESULTS = Object.freeze(["answered", "not_reached", "refused", "charge_unknown", "odd_answer", "no_room"] as const);
export type PreviewGateTrialResult = typeof PREVIEW_GATE_TRIAL_RESULTS[number];
/**
 * The gate's own trial calls: whether it holds every call back after four failures in a row to reach its vendor, while it asks the
 * vendor itself (`holdingBack`); and after a halt where its vendor could not be reached: whether it tries by itself now (`waiting`; if
 * not, a halted gate waits for the Owner), when next, how many it sent for this halt and what the last one found, today's
 * count, and the times it opened itself again, newest first (at most 10).
 * `clearsFrom`: the lowest count of failures an open gate clears by itself, by a small call of its own once its vendor is back; absent
 * from a gate that clears none, as are the next two. While it counts, `nextAt`, `lastAt` and `lastResult` tell of those calls. `lastFailedAt`:
 * the last failure it still counts. `lastAnsweredAt`: the vendor's last normal answer to any call. Both outlive a restart of the gate.
 */
export type PreviewGateTrials = Readonly<{
  holdingBack: boolean;
  waiting: boolean;
  nextAt: string | null;
  asked: number;
  lastAt: string | null;
  lastResult: PreviewGateTrialResult | null;
  today: number;
  reopened: readonly Readonly<{ at: string; haltedAt: string }>[];
  clearsFrom?: number;
  lastFailedAt?: string | null;
  lastAnsweredAt?: string | null;
}>;
/** How many calls the running gate turned away today, by its reason, counted since `since` (a restart starts it again). */
export type PreviewGateTurnedAway = Readonly<{
  since: string;
  reasons: readonly Readonly<{ why: PreviewTurnedAway; count: number; lastAt: string }>[];
}>;

/**
 * The day's own limit of the gate, money or calls: how many calls it refused today, the newest one, and since when: the first such
 * refusal after which the gate took no call (null once it took one). `withoutRunning`: the newest would have been refused with no
 * call still running too; false: it may fit again once those end. Kept in the gate's memory: a restart starts it again.
 */
export type PreviewGateLimitRefusals = Readonly<{
  today: number;
  since: string | null;
  lastAt: string | null;
  why: "DAY_BUDGET" | "DAY_CALLS" | null;
  withoutRunning: boolean | null;
}>;

/** One gate's `/state` answer. Every moment is the gate's own text, kept byte for byte (a re-open names its halt by it). */
export type PreviewGateState = Readonly<{
  provider: string;
  state: "active" | "initialized" | "halted";
  reason: string | null;
  haltedAt: string | null;
  activatedAt: string | null;
  openUntilUtc: string | null;
  windowOpen: boolean;
  today: string;
  enabledModels: readonly string[];
  counts: Readonly<Record<PreviewGateStateCount, number>>;
  /** The newest halts first (at most 20); `haltsTotal` counts every halt the gate kept. */
  halts: readonly Readonly<{ reason: string; at: string; entryId: string | null }>[];
  haltsTotal: number;
  haltEntry: PreviewGateHaltEntry | null;
  reopen: Readonly<{ offered: boolean; allowedNow: boolean; refusal: PreviewGateReopenRefusalCode | null; usedToday: number; dayLimit: number }>;
  /** The website's re-opens, newest first (at most 10). */
  reopens: readonly Readonly<{ at: string; reason: string }>[];
  serverCommand: string;
  /** These four: only from a port that asks (`details`) and a gate that knows the question; absent means the gate did not say. */
  trials?: PreviewGateTrials;
  turnedAway?: PreviewGateTurnedAway;
  limitRefusals?: PreviewGateLimitRefusals;
  /** How much of the day's limit ended calls used, the larger of money and calls, in hundredths of a percent (0 to 10000). */
  endedShare?: number;
}>;

export interface PreviewGateStatePort {
  state(signal?: AbortSignal): Promise<PreviewGateState>;
  /** Opens the halted gate again, for exactly the halt named; the answer is the gate's state read after it wrote. */
  reopen(halt: Readonly<{ haltedAt: string; reason: string }>, signal?: AbortSignal): Promise<PreviewGateState>;
}

/** The gate refused a re-open with one of its `REOPEN_*` codes: nothing changed on the gate. */
export class PreviewGateReopenRefusal extends TypedDomainError {
  constructor(readonly refusal: PreviewGateReopenRefusalCode) {
    super(refusal, `Private preview gate refused the re-open: ${refusal}`);
    this.name = "PreviewGateReopenRefusal";
  }
}

/** A read of every gate side by side for one page: a gate that has not answered in this long is shown as not answering. */
export const PREVIEW_GATE_STATE_TIMEOUT_MS = 4_000 as const;
/** A re-open waits for the gate's exclusive lock (at most 10 s on the gate's side), then writes. */
export const PREVIEW_GATE_REOPEN_TIMEOUT_MS = 15_000 as const;
/** The answer is a few kilobytes; anything above this is not the gate's answer. */
export const PREVIEW_GATE_STATE_REPLY_MAX_BYTES = 64 * 1024;

const STATE_KEYS = Object.freeze(["activated_at", "counts", "enabled_models", "halt_entry", "halted_at", "halts", "halts_total", "open_until_utc",
  "provider", "reason", "reopen", "reopens", "server_command", "state", "today", "window_open"]);
const HALT_ENTRY_KEYS = new Set(["model", "entry_state", "entry_reason", "http_status", "invalid_reason", "elapsed_seconds", "reserved_at"]);
const REOPEN_KEYS = Object.freeze(["allowed_now", "day_limit", "offered", "refusal", "used_today"]);
const STATES = new Set(["active", "initialized", "halted"]);
const REFUSALS: ReadonlySet<string> = new Set(PREVIEW_GATE_REOPEN_REFUSALS);
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u;
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const REASON = /^[a-z][a-z0-9_]{0,63}$/u;
const PROVIDER = /^[a-z][a-z0-9_-]{0,63}$/u;

function unreachable(detail: string): TypedDomainError {
  return new TypedDomainError(PREVIEW_GATE_UNREACHABLE, `Private preview gate state read failed: ${detail}`);
}
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const exactKeys = (row: Record<string, unknown>, keys: readonly string[]) => {
  const own = Object.keys(row).sort();
  return own.length === keys.length && own.every((key, index) => key === keys[index]);
};
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const instant = (value: unknown): value is string => typeof value === "string" && value.length <= 40 && INSTANT.test(value) && Number.isFinite(Date.parse(value));
const optionalInstant = (value: unknown): value is string | null => value === null || instant(value);
const reason = (value: unknown): value is string => typeof value === "string" && REASON.test(value);
const text = (value: unknown, most: number): value is string => typeof value === "string" && value.length >= 1 && value.length <= most;

/** A halt entry: the gate may leave a fact out or write it null; any other member or type is not its answer. */
function parseHaltEntry(value: unknown): PreviewGateHaltEntry | null | undefined {
  if (value === null) return null;
  if (!isObject(value) || Object.keys(value).some((key) => !HALT_ENTRY_KEYS.has(key))) return undefined;
  const fact = (key: string) => Object.hasOwn(value, key) ? value[key] : null;
  const [model, entryState, entryReason, httpStatus, invalidReason, elapsedSeconds, reservedAt] =
    ["model", "entry_state", "entry_reason", "http_status", "invalid_reason", "elapsed_seconds", "reserved_at"].map(fact);
  if (model !== null && !text(model, 200)) return undefined;
  if (entryState !== null && !text(entryState, 64)) return undefined;
  if (entryReason !== null && !text(entryReason, 64)) return undefined;
  if (httpStatus !== null && (typeof httpStatus !== "number" || !Number.isInteger(httpStatus) || httpStatus < 100 || httpStatus > 999)) return undefined;
  if (invalidReason !== null && !text(invalidReason, 200)) return undefined;
  if (elapsedSeconds !== null && (typeof elapsedSeconds !== "number" || !Number.isFinite(elapsedSeconds) || elapsedSeconds < 0 || elapsedSeconds > 10_000_000)) return undefined;
  if (!optionalInstant(reservedAt)) return undefined;
  return Object.freeze({ model: model as string | null, entryState: entryState as string | null, entryReason: entryReason as string | null,
    httpStatus: httpStatus as number | null, invalidReason: invalidReason as string | null, elapsedSeconds: elapsedSeconds as number | null, reservedAt });
}

const TRIALS_KEYS = Object.freeze(["asked", "holding_back", "last_at", "last_result", "next_at", "reopened", "today", "waiting"]);
const CLEARING_KEYS = Object.freeze(["clears_from", "last_answered_at", "last_failed_at"]);
/** `said`: a gate that clears its counts by itself says three members more, all of them. */
function parseTrials(said: unknown): PreviewGateTrials | undefined {
  if (!isObject(said)) return undefined;
  const { clears_from: clearsFrom, last_failed_at: lastFailedAt, last_answered_at: lastAnsweredAt, ...value } = said;
  const clears = CLEARING_KEYS.some((name) => name in said);
  if (clears && (!count(clearsFrom) || clearsFrom < 1 || !optionalInstant(lastFailedAt) || !optionalInstant(lastAnsweredAt))) return undefined;
  if (!exactKeys(value, TRIALS_KEYS) || typeof value.waiting !== "boolean" || typeof value.holding_back !== "boolean" || !count(value.asked) || !count(value.today)
    || !optionalInstant(value.next_at) || !optionalInstant(value.last_at) || (value.waiting ? value.next_at === null : value.next_at !== null && !clears)
    || !Array.isArray(value.reopened) || value.reopened.length > 10) return undefined;
  const lastResult = PREVIEW_GATE_TRIAL_RESULTS.find((one) => one === value.last_result) ?? null;
  if (lastResult === null && value.last_result !== null) return undefined;
  const reopened: { at: string; haltedAt: string }[] = [];
  for (const one of value.reopened) {
    if (!isObject(one) || !exactKeys(one, ["at", "halted_at"]) || !instant(one.at) || !instant(one.halted_at)) return undefined;
    reopened.push(Object.freeze({ at: one.at, haltedAt: one.halted_at }));
  }
  return Object.freeze({ holdingBack: value.holding_back, waiting: value.waiting, nextAt: value.next_at, asked: value.asked, lastAt: value.last_at, lastResult,
    today: value.today, reopened: Object.freeze(reopened),
    ...(clears ? { clearsFrom: clearsFrom as number, lastFailedAt: lastFailedAt as string | null, lastAnsweredAt: lastAnsweredAt as string | null } : {}) });
}
/** A reason this release does not know is left out: the others still count. */
function parseTurnedAway(value: unknown): PreviewGateTurnedAway | undefined {
  if (!isObject(value) || !exactKeys(value, ["reasons", "since"]) || !instant(value.since) || !Array.isArray(value.reasons)
    || value.reasons.length > 64) return undefined;
  const reasons: { why: PreviewTurnedAway; count: number; lastAt: string }[] = [];
  for (const one of value.reasons) {
    if (!isObject(one) || !exactKeys(one, ["count", "last_at", "why"]) || typeof one.why !== "string" || !count(one.count)
      || !instant(one.last_at)) return undefined;
    const why = PREVIEW_TURNED_AWAY.find((known) => known === one.why);
    if (why !== undefined) reasons.push(Object.freeze({ why, count: one.count, lastAt: one.last_at }));
  }
  return Object.freeze({ since: value.since, reasons: Object.freeze(reasons) });
}
function parseLimitRefusals(value: unknown): PreviewGateLimitRefusals | undefined {
  if (!isObject(value) || !exactKeys(value, ["last_at", "since", "today", "why", "without_running"]) || !count(value.today)
    || !optionalInstant(value.since) || !optionalInstant(value.last_at)) return undefined;
  const { why, without_running: withoutRunning } = value;
  if ((why !== null && why !== "DAY_BUDGET" && why !== "DAY_CALLS") || (withoutRunning !== null && typeof withoutRunning !== "boolean")) return undefined;
  if (value.today === 0 ? value.since !== null || value.last_at !== null || why !== null || withoutRunning !== null
    : value.last_at === null || why === null || withoutRunning === null) return undefined;
  return Object.freeze({ today: value.today, since: value.since, lastAt: value.last_at, why, withoutRunning });
}
const FULL_SHARE = 10_000;

/**
 * The gate's `/state` answer, read strictly; undefined for any other shape. `asked`: the request asked for the details
 * (trials, calls turned away, the day's limit), so all four members are there (and only then).
 */
export function parsePreviewGateState(value: unknown, asked = false): PreviewGateState | undefined {
  if (!isObject(value)) return undefined;
  if (asked) {
    const { trials: saidTrials, turned_away: saidTurnedAway, limit_refusals: saidLimit, ended_share: endedShare, ...plain } = value;
    const [state, trials, turnedAway, limitRefusals] = [parsePreviewGateState(plain), parseTrials(saidTrials), parseTurnedAway(saidTurnedAway), parseLimitRefusals(saidLimit)];
    return state === undefined || trials === undefined || turnedAway === undefined || limitRefusals === undefined || !count(endedShare) || endedShare > FULL_SHARE
      ? undefined : Object.freeze({ ...state, trials, turnedAway, limitRefusals, endedShare });
  }
  if (!exactKeys(value, STATE_KEYS)) return undefined;
  const { provider, state, today, counts, halts, reopens } = value;
  if (typeof provider !== "string" || !PROVIDER.test(provider)) return undefined;
  if (typeof state !== "string" || !STATES.has(state)) return undefined;
  if (value.reason !== null && !reason(value.reason)) return undefined;
  if (!optionalInstant(value.halted_at) || !optionalInstant(value.activated_at) || !optionalInstant(value.open_until_utc)) return undefined;
  // A halted gate always names its halt: the page and a re-open need both.
  if (state === "halted" && (value.reason === null || value.halted_at === null)) return undefined;
  if (typeof value.window_open !== "boolean" || typeof today !== "string" || !DAY.test(today)) return undefined;
  const models = value.enabled_models;
  if (!Array.isArray(models) || models.length > 64 || models.some((model) => !text(model, 200)) || new Set(models).size !== models.length) return undefined;
  if (!isObject(counts) || !exactKeys(counts, [...PREVIEW_GATE_STATE_COUNTS].sort()) || PREVIEW_GATE_STATE_COUNTS.some((name) => !count(counts[name]))) return undefined;
  if (!Array.isArray(halts) || halts.length > 20) return undefined;
  const pastHalts: { reason: string; at: string; entryId: string | null }[] = [];
  for (const halt of halts) {
    if (!isObject(halt)) return undefined;
    const keys = Object.keys(halt).sort();
    const withEntry = keys.length === 3 && keys.join(",") === "at,entry_id,reason";
    if (!withEntry && keys.join(",") !== "at,reason") return undefined;
    // The entry a past halt names is any text the gate keeps (the page never shows it); an empty one names none.
    if (!reason(halt.reason) || !instant(halt.at) || (withEntry && (typeof halt.entry_id !== "string" || halt.entry_id.length > 512))) return undefined;
    pastHalts.push(Object.freeze({ reason: halt.reason, at: halt.at, entryId: withEntry && halt.entry_id !== "" ? halt.entry_id as string : null }));
  }
  if (!count(value.halts_total) || value.halts_total < pastHalts.length) return undefined;
  const haltEntry = parseHaltEntry(value.halt_entry);
  if (haltEntry === undefined) return undefined;
  const reopen = value.reopen;
  if (!isObject(reopen) || !exactKeys(reopen, REOPEN_KEYS)) return undefined;
  if (typeof reopen.offered !== "boolean" || typeof reopen.allowed_now !== "boolean") return undefined;
  if (reopen.refusal !== null && (typeof reopen.refusal !== "string" || !REFUSALS.has(reopen.refusal))) return undefined;
  // One check decides both on the gate: a re-open allowed now has no refusal.
  if (reopen.allowed_now && reopen.refusal !== null) return undefined;
  if (!count(reopen.used_today) || typeof reopen.day_limit !== "number" || !Number.isSafeInteger(reopen.day_limit) || reopen.day_limit < 1 || reopen.day_limit > 100) return undefined;
  if (!Array.isArray(reopens) || reopens.length > 10) return undefined;
  const pastReopens: { at: string; reason: string }[] = [];
  for (const reopened of reopens) {
    if (!isObject(reopened) || !exactKeys(reopened, ["at", "reason"]) || !instant(reopened.at) || !reason(reopened.reason)) return undefined;
    pastReopens.push(Object.freeze({ at: reopened.at, reason: reopened.reason }));
  }
  if (!text(value.server_command, 2048)) return undefined;
  return Object.freeze({
    provider, state: state as PreviewGateState["state"], reason: value.reason as string | null, haltedAt: value.halted_at,
    activatedAt: value.activated_at, openUntilUtc: value.open_until_utc, windowOpen: value.window_open, today,
    enabledModels: Object.freeze([...(models as string[])]),
    counts: Object.freeze(Object.fromEntries(PREVIEW_GATE_STATE_COUNTS.map((name) => [name, counts[name] as number]))) as Readonly<Record<PreviewGateStateCount, number>>,
    halts: Object.freeze(pastHalts), haltsTotal: value.halts_total, haltEntry,
    reopen: Object.freeze({ offered: reopen.offered, allowedNow: reopen.allowed_now, refusal: reopen.refusal as PreviewGateReopenRefusalCode | null,
      usedToday: reopen.used_today, dayLimit: reopen.day_limit }),
    reopens: Object.freeze(pastReopens), serverCommand: value.server_command
  });
}

/** A refusal body the gate writes for a re-open it will not make: exactly `{"error": "REOPEN_…"}`. Anything else is not one. */
function reopenRefusalOf(value: unknown): PreviewGateReopenRefusalCode | undefined {
  return isObject(value) && exactKeys(value, ["error"]) && typeof value.error === "string" && REFUSALS.has(value.error)
    ? value.error as PreviewGateReopenRefusalCode : undefined;
}

/** The gate answered 409 to a read of its state: what a gate from before a question was known answers to it. */
class StateQuestionRefused extends TypedDomainError {
  constructor() { super(PREVIEW_GATE_UNREACHABLE, "Private preview gate state read failed: refused"); }
}

/** One POST over the gate's socket: the gate's answer on 200, its re-open refusal on a 409 that names one (`refusals`), else unreachable. */
function post(socketPath: string, path: "/state" | "/reopen", body: unknown, timeoutMs: number, refusals: boolean, signal?: AbortSignal, asked = false): Promise<PreviewGateState> {
  const data = JSON.stringify(body);
  return new Promise<PreviewGateState>((resolve, reject) => {
    const request = httpRequest({ socketPath, path, method: "POST",
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(data) } }, response => {
      const chunks: Buffer[] = []; let bytes = 0;
      // Settle on every path: a destroy without an error emits only 'close'.
      response.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes <= PREVIEW_GATE_STATE_REPLY_MAX_BYTES) { chunks.push(chunk); return; }
        reject(unreachable("reply too large"));
        response.destroy();
      });
      response.on("error", () => reject(unreachable("reply unavailable")));
      response.on("close", () => { if (!response.complete) reject(unreachable("reply unavailable")); });
      response.on("end", () => {
        let parsed: unknown;
        try { parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { reject(unreachable("reply invalid")); return; }
        if (response.statusCode === 409 && refusals) {
          const refusal = reopenRefusalOf(parsed);
          reject(refusal === undefined ? unreachable("refused") : new PreviewGateReopenRefusal(refusal));
          return;
        }
        if (response.statusCode === 409 && asked) { reject(new StateQuestionRefused()); return; }
        if (response.statusCode !== 200) { reject(unreachable(`status ${String(response.statusCode)}`)); return; }
        const state = parsePreviewGateState(parsed, asked);
        if (state === undefined) { reject(unreachable("reply shape invalid")); return; }
        resolve(state);
      });
    });
    const canceled = () => request.destroy(new Error("Private preview gate state read canceled"));
    signal?.addEventListener("abort", canceled, { once: true });
    if (signal?.aborted) canceled();
    request.on("close", () => {
      signal?.removeEventListener("abort", canceled);
      // A request closed before any response settles here; after a response this is a no-op.
      reject(unreachable("closed"));
    });
    request.setTimeout(timeoutMs, () => request.destroy());
    request.on("error", () => reject(unreachable("unavailable")));
    request.end(data);
  });
}

/**
 * Local IPC only, on the gate's own socket and peer allow-list. `state` is read-only; `reopen` sends exactly the halt it
 * means and is never sent again by this port: a re-open that got no answer may or may not have happened, and only a new
 * read of `/state` can tell. With `details`, `state` also asks for the gate's trial calls, the calls it turned
 * away and its day's limit; a gate that does not know the question refuses it, and is asked once more without it, so all are absent.
 */
export function createPreviewGateStateRpcPort(
  config: Readonly<{ budget_socket: string; scope_id: string }>,
  timeouts: Readonly<{ stateMs?: number; reopenMs?: number }> = {},
  asks: Readonly<{ details?: boolean }> = {}
): PreviewGateStatePort {
  const socketPath = config.budget_socket;
  const stateMs = timeouts.stateMs ?? PREVIEW_GATE_STATE_TIMEOUT_MS;
  const reopenMs = timeouts.reopenMs ?? PREVIEW_GATE_REOPEN_TIMEOUT_MS;
  const plain = (signal?: AbortSignal) => post(socketPath, "/state", { scope_id: config.scope_id }, stateMs, false, signal);
  return Object.freeze({
    state: (signal?: AbortSignal) => asks.details !== true ? plain(signal)
      : post(socketPath, "/state", { scope_id: config.scope_id, details: true }, stateMs, false, signal, true)
        .catch((error: unknown) => { if (error instanceof StateQuestionRefused) return plain(signal); throw error; }),
    reopen: (halt: Readonly<{ haltedAt: string; reason: string }>, signal?: AbortSignal) =>
      post(socketPath, "/reopen", { scope_id: config.scope_id, halted_at: halt.haltedAt, reason: halt.reason }, reopenMs, true, signal)
  });
}
