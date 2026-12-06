import {
  AskParentSchema,
  AskRequestSchema,
  PublicDigParentSchema,
  SavedQuestionIdSchema,
  StartCheckSchema,
  StartPathsSchema,
  ContractHttpError,
  createContractClient,
  DepthParamsSchema,
  PLAN_TIERS,
  type Answer,
  type ArgumentLanguage,
  type AskParent,
  type PublicDigParent,
  type PurposeLines,
  type AskRequest,
  type ContractClient,
  type DepthParams,
  type QuestionLanguageChoice,
  type RunProjection,
  type SiteLanguage,
  type StartCheck,
  type StartPaths
} from "@debateai/contract";
import type {
  DebateAdaptiveDepthApprovalRequest,
  DebateAdaptiveDepthApprovalResponse,
  DebateAdaptiveDepthDryRunResponse,
  DebateDetail,
  DebateScoringResponse,
  Generation,
  ScoringFeedbackResponse,
  ScoringFeedbackVote,
  WorkerStatus
} from "./types.js";
import { readAnswerFloor, type AnswerFloorRead } from "./v3/floorAnswer.js";
import { QuestionLanguageChoiceNeededError } from "./v3/requestFailure.js";
import { readAnswerMapView, type AnswerMapViewRead } from "./v3/mapView.js";
import { noteReleaseHeader, withNewerVersionWatch } from "./v3/releaseWatch.js";
import { isModelStrength } from "./modelStrength.js";
import {
  adaptiveDepthUnavailable,
  debateDetailFromAnswer,
  debateDetailFromRunProjection,
  scoringUnavailable,
  settingsViewFromDeployment,
  workersFromDeployment,
  type SettingsView
} from "./v3/adapter.js";
import composeEnglish from "../messages/en/compose.json" with { type: "json" };
import type { MessageCatalog } from "./i18n/translate.js";

/**
 * UI-01 (DR-145): V2's browser data access, swapped onto V3's typed contract
 * client. Same-origin by default — the browser only ever talks to this app's
 * own /api proxy (ACC-01 rev-3 pattern); the acceptance upstream is a
 * server-only concern. Cross-origin-capable bases are rejected loudly at
 * import time.
 */

export const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "/api";

function normalizeSameOriginApiPath(apiBase: string): string {
  const normalized = apiBase.trim().replace(/\/+$/, "");
  // Rev-3 advisory A1: the WHATWG URL parser treats "\" as "/" for special
  // schemes, so any backslash form ("/\evil.test") can escape the origin.
  // Refuse every backslash outright, refuse ".." path escapes, then prove the
  // survivor stays on a sentinel origin by round-tripping it.
  if (normalized.length === 0 || normalized.includes("\\")) {
    throw new Error("NEXT_PUBLIC_API_BASE_MUST_BE_SAME_ORIGIN_PATH");
  }
  if (!normalized.startsWith("/") || normalized.startsWith("//")) {
    throw new Error("NEXT_PUBLIC_API_BASE_MUST_BE_SAME_ORIGIN_PATH");
  }
  if (normalized.includes("?") || normalized.includes("#") || normalized.split("/").some((segment) => {
    let decoded: string;
    try { decoded = decodeURIComponent(segment); } catch { return true; }
    return decoded === "." || decoded === ".." || decoded.includes("/") || decoded.includes("\\");
  })) {
    throw new Error("NEXT_PUBLIC_API_BASE_MUST_BE_SAME_ORIGIN_PATH");
  }
  let resolved: URL;
  try {
    resolved = new URL(`${normalized}/origin-probe`, "http://sentinel.invalid");
  } catch {
    throw new Error("NEXT_PUBLIC_API_BASE_MUST_BE_SAME_ORIGIN_PATH");
  }
  if (resolved.origin !== "http://sentinel.invalid"
    || resolved.pathname !== `${normalized}/origin-probe`) {
    throw new Error("NEXT_PUBLIC_API_BASE_MUST_BE_SAME_ORIGIN_PATH");
  }
  return normalized;
}

/** The readable cookie the API sets beside the HttpOnly session cookie. */
const CSRF_COOKIE_NAME = "__Host-debateai-csrf";

/**
 * True when this browser holds no session it can use. The session cookie is HttpOnly, but the API always sets and
 * clears the readable CSRF cookie together with it, with the same lifetime, and the website removes the readable one
 * when the API says the session it names has ended (`forgetEndedSession`). So a browser without the CSRF cookie has no
 * usable session. False without a document (a server render), where nothing about the browser's cookies is known.
 */
export function holdsNoSession(): boolean {
  return typeof document !== "undefined" && readBrowserCsrfCookie(CSRF_COOKIE_NAME) === null;
}

/**
 * The readable session cookie's value as a request is sent, for `forgetEndedSession` to compare with once the answer is
 * in. Null when the browser holds none, or without a document.
 */
export function heldSessionCookie(): string | null {
  return readBrowserCsrfCookie(CSRF_COOKIE_NAME);
}

/**
 * The API answers 401 SESSION_REQUIRED when the session cookie the browser sent names no session it still accepts: the
 * session expired, was ended from another device or by a password reset, or the account can no longer sign in. The API
 * clears no cookie then, so both stay in the browser, and every later page would send its reads and get the same 401.
 * Each such 401 makes the browser forget the site password it sent at the edge, so each page asked for it again.
 *
 * After that answer the website removes the readable cookie itself: `holdsNoSession` is then true, and the session reads
 * are answered here until the person signs in again. Only when the cookie still holds the value it held as the request
 * was sent (`heldBefore`): a sign-in in another tab meanwhile set a new one, which stays. Answers under /v1/admin/ do
 * not count: there the API gives the same answer when its second look at the session after the work fails, a database
 * failure included, while the session is still good. Any other answer, or one that is not the API's JSON (the edge's
 * own request for the site password), changes nothing.
 */
export async function forgetEndedSession(path: string, response: Response, heldBefore: string | null): Promise<void> {
  if (heldBefore === null || response.status !== 401 || path.startsWith("/v1/admin/")) return;
  let code: unknown = null;
  try {
    const body: unknown = await response.clone().json();
    code = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : null;
  } catch {
    return;
  }
  if (code !== "SESSION_REQUIRED" || heldSessionCookie() !== heldBefore) return;
  document.cookie = `${CSRF_COOKIE_NAME}=; Path=/; Max-Age=0; Secure; SameSite=Lax`;
}

/**
 * True when this browser holds no team sign-in. The team cookie is HttpOnly, but the API sets the readable team CSRF
 * cookie in the same response, with the same lifetime, and clears neither on its own: they end together. Without it
 * every team-only read is refused (401). False without a document (a server render).
 */
export function holdsNoStaffSession(): boolean {
  return typeof document !== "undefined" && readBrowserCsrfCookie("__Host-debateai-staff-csrf") === null;
}

/**
 * True when this browser holds no password reset in progress. The reset cookie is HttpOnly, but the API's exchange sets
 * the readable reset CSRF cookie in the same response, with the same lifetime, and no route clears either one early:
 * after a completed or cancelled reset both stay until that lifetime ends, so the page can still read how it ended.
 * Without the readable one the status read could only be refused (401). False without a document (a server render).
 */
export function holdsNoPasswordReset(): boolean {
  return typeof document !== "undefined" && readBrowserCsrfCookie("__Host-debateai-password-reset-csrf") === null;
}

/**
 * True when this browser holds no authenticator recovery in progress, by the same rule as a password reset: the API's
 * exchange sets the HttpOnly recovery cookie and the readable recovery CSRF cookie together, with the same lifetime,
 * and clears neither early. False without a document (a server render).
 */
export function holdsNoMfaRecovery(): boolean {
  return typeof document !== "undefined" && readBrowserCsrfCookie("__Host-debateai-mfa-recovery-csrf") === null;
}

/**
 * The fetch the password reset and authenticator recovery pages send their requests through. Their status reads are
 * answered by the server only for a browser that holds that reset (or recovery); without one the API can only refuse
 * them (401), and that refusal makes the browser forget the site password. A browser that holds neither readable cookie
 * gets the API's own refusal from here, without a request, so the page shows what it would have shown. Every other
 * request goes out as before. `fetchImplementation` is looked up at each request when not given.
 */
export function createRecoveryFetch(apiBase: string = API_BASE, fetchImplementation?: typeof fetch): typeof fetch {
  const base = normalizeSameOriginApiPath(apiBase);
  const statusReads: ReadonlyMap<string, Readonly<{ holdsNone: () => boolean; refusal: string }>> = new Map([
    [`${base}/v1/auth/password-reset/status`, { holdsNone: holdsNoPasswordReset, refusal: "PASSWORD_RESET_INVALID" }],
    [`${base}/v1/auth/mfa-recovery/status`, { holdsNone: holdsNoMfaRecovery, refusal: "MFA_RECOVERY_INVALID" }]
  ]);
  return ((input, init) => {
    const read = typeof input === "string" && (init?.method ?? "GET").toUpperCase() === "GET" ? statusReads.get(input) : undefined;
    if (read !== undefined && read.holdsNone()) {
      return Promise.resolve(new Response(JSON.stringify({ error: read.refusal }), {
        status: 401,
        headers: { "content-type": "application/json" }
      }));
    }
    return (fetchImplementation ?? fetch)(input, init);
  }) as typeof fetch;
}

/**
 * Reads the API can only refuse without a session. A browser holding none answers them itself with the API's own
 * refusal: every 401 a page receives makes the browser forget the site password it sent at the edge, so a refused
 * read on a signed-out page would ask for that password again.
 */
const SESSION_ONLY_READS: ReadonlySet<string> = new Set(["/v1/session", "/v1/asks/room"]);

function sessionRequiredResponse(): Response {
  return new Response(JSON.stringify({ error: "SESSION_REQUIRED" }), {
    status: 401,
    headers: { "content-type": "application/json" }
  });
}

/**
 * Rewrites contract-client URLs onto the same-origin proxy path. Rev-3
 * advisory A4: a Request input would silently drop method, headers, and body
 * under rewriting, so it is refused loudly instead of forwarded wrong.
 * Side-by-side spec §7 (plan C13): every answer's x-debateai-release is read,
 * so a page built by an older release learns that a newer one is out.
 */
export function createSameOriginFetch(
  apiBase: string,
  fetchImplementation: typeof fetch = fetch
): typeof fetch {
  const sameOriginApiPath = normalizeSameOriginApiPath(apiBase);
  return ((input, init) => {
    if (input instanceof Request) {
      return Promise.reject(
        new Error("PROXY_FETCH_REQUEST_INPUT_UNSUPPORTED: pass a URL plus init so method, headers, and body forward faithfully")
      );
    }
    const contractUrl = new URL(String(input));
    if ((init?.method ?? "GET").toUpperCase() === "GET" && SESSION_ONLY_READS.has(contractUrl.pathname) && holdsNoSession()) {
      return Promise.resolve(sessionRequiredResponse());
    }
    const heldBefore = heldSessionCookie();
    return fetchImplementation(`${sameOriginApiPath}${contractUrl.pathname}${contractUrl.search}`, init)
      .then(async (response) => {
        noteReleaseHeader(response.headers.get("x-debateai-release"));
        // Before the caller sees the refusal, so whatever it does next already finds no session here.
        await forgetEndedSession(contractUrl.pathname, response, heldBefore);
        return response;
      });
  }) as typeof fetch;
}

/** The request settings a shared read may carry; a request with any other setting is always sent on its own. */
const SHAREABLE_INIT_KEYS: ReadonlySet<string> = new Set(["method", "headers", "cache", "credentials", "mode", "redirect", "body", "signal"]);

/**
 * The key two reads share when they are the same read: the address, every header and the settings that change what is
 * sent. Null for a request that is never shared: anything but a GET, one with a body or an AbortSignal (its caller may
 * cancel it alone), an event stream (each reader needs its own live connection), or one with any other setting.
 */
function sharedReadKey(input: RequestInfo | URL, init: RequestInit | undefined): string | null {
  if (input instanceof Request) return null;
  if ((init?.method ?? "GET").toUpperCase() !== "GET") return null;
  if (init?.body !== undefined && init.body !== null) return null;
  if (init?.signal !== undefined && init.signal !== null) return null;
  if (init !== undefined && Object.keys(init).some((key) => !SHAREABLE_INIT_KEYS.has(key))) return null;
  const address = String(input);
  const path = address.split(/[?#]/u)[0] ?? "";
  if (path.endsWith("/events")) return null;
  const headers = new Headers(init?.headers);
  if ((headers.get("accept") ?? "").toLowerCase().includes("text/event-stream")) return null;
  return JSON.stringify([
    address, [...headers.entries()], init?.cache ?? null, init?.credentials ?? null, init?.mode ?? null, init?.redirect ?? null
  ]);
}

/**
 * Parts of one page often ask for the same thing at the same moment (the debate's run read for two different lines, the
 * session for the header and the gate). While a GET is in flight, an identical GET joins it instead of going out again,
 * and every caller gets its own copy of the answer to read. The entry is dropped as soon as the answer (or the failure)
 * arrives, so a later read always goes to the server and nothing can be stale.
 */
export function shareInFlightGets(fetchImplementation: typeof fetch): typeof fetch {
  const inFlight = new Map<string, Promise<Response>>();
  return ((input, init) => {
    const key = sharedReadKey(input, init);
    if (key === null) return fetchImplementation(input, init);
    let shared = inFlight.get(key);
    if (shared === undefined) {
      const sent = Promise.resolve().then(() => fetchImplementation(input, init));
      shared = sent;
      const forget = (): void => {
        if (inFlight.get(key) === sent) inFlight.delete(key);
      };
      sent.then(forget, forget);
      inFlight.set(key, sent);
    }
    // The shared answer itself is never read: each caller reads a copy of it, so no caller can use up another's body.
    return shared.then((response) => response.clone());
  }) as typeof fetch;
}

export function createBrowserContractClient(
  fetchImplementation: typeof fetch = fetch,
  apiBase: string = API_BASE
): ContractClient {
  const contractOrigin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  // Side-by-side spec §7 (plan C13): an answer this page cannot read, or one a newer release made, also shows the note.
  return withNewerVersionWatch(createContractClient(
    contractOrigin,
    createSameOriginFetch(apiBase, shareInFlightGets(fetchImplementation)),
    { mode: "cookie" }
  ));
}

export const contractClient: ContractClient = createBrowserContractClient();

export const COOKIE_SESSION_MARKER = "cookie-session";

function requireToken(token?: string | null): string {
  const resolved = token ?? COOKIE_SESSION_MARKER;
  if (resolved === null || resolved.length === 0) {
    throw new ContractHttpError("SESSION_REQUIRED", 401, "Every V3 read is asker-scoped; sign in first.");
  }
  return resolved;
}

export function isNotFound(failure: unknown): boolean {
  return failure instanceof ContractHttpError && failure.code === "NOT_FOUND";
}

/** readSession proves the browser's HttpOnly cookie names a real asker identity. */
export async function validateSession(client: ContractClient = contractClient): Promise<void> {
  await client.readSession();
}

/**
 * `questionLanguage` is the language the run read recorded for the question
 * (spec 2026-09-26 §14.3), on every kind of bundle: the page's "starting"
 * render did no server read, so this is where the page learns it. Null when
 * the run records none, or when the id was an answer id and no run was read.
 * `floorRead` is a served answer's floor (spec §14.4.4, Task M6), read beside
 * the answer: a components-only answer's record, and nothing for any other.
 */
export type DebateBundle =
  | { kind: "served"; answer: Answer; detail: DebateDetail; run: null; questionLanguage: ArgumentLanguage | null; floorRead: AnswerFloorRead; mapViewRead?: AnswerMapViewRead }
  | { kind: "loading"; answer: null; detail: DebateDetail; run: RunProjection; questionLanguage: ArgumentLanguage | null }
  | { kind: "failed"; answer: null; detail: DebateDetail; run: RunProjection; questionLanguage: ArgumentLanguage | null };

export type DebateBundleReadOptions = Readonly<{
  /** A terminal stream event says an answer may already exist even if the run projection lags. */
  answerExpected?: boolean;
  /** A served answer already rendered by SSR is authoritative over a lagging projection. */
  currentAnswer?: Answer | null;
  /** The reader's `compose` catalogue: the projected detail's labels follow the interface locale. */
  catalog?: MessageCatalog;
  /** The reader's locale, for the projection's plural forms. */
  locale?: string;
}>;

async function servedDebateBundle(
  answer: Answer,
  catalog: MessageCatalog,
  run: RunProjection | null,
  client: Pick<ContractClient, "readAnswerDisclosure" | "readAnswerMapView">
): Promise<DebateBundle> {
  // The floor and the map view (debate shape P2c) both need only the answer: one round trip.
  const [floorRead, mapViewRead] = await Promise.all([readAnswerFloor(client, answer), readAnswerMapView(client, answer)]);
  return {
    kind: "served",
    answer,
    detail: debateDetailFromAnswer(answer, catalog),
    run: null,
    questionLanguage: run?.argument_language ?? null,
    floorRead,
    mapViewRead
  };
}

/**
 * Reads the run projection first so an ask redirect does not poll two
 * deliberately absent answer resources while generation is in flight.
 * Answer ids remain supported through one run miss followed by readAnswer.
 */
export async function getDebateBundle(
  id: string,
  token: string,
  client: ContractClient = contractClient,
  options: DebateBundleReadOptions = {}
): Promise<DebateBundle> {
  const catalog = options.catalog ?? composeEnglish;
  let run: RunProjection | null = null;
  try {
    run = await client.readRun(id);
  } catch (failure) {
    if (!isNotFound(failure)) throw failure;
  }
  if (run !== null) {
    if (run.synthesis_check === "CHECKING") {
      return { kind: "loading", answer: null, detail: debateDetailFromRunProjection(run, catalog, options.locale),
        run, questionLanguage: run.argument_language ?? null };
    }
    // A terminal stream signal may arrive before the run projection catches up.
    // Background polls pass answerExpected=false; an explicit CHECKING projection
    // is held above even when a terminal signal has arrived.
    if (run.state === "SETTLED" || options.answerExpected) {
      try {
        return await servedDebateBundle(await client.readRunAnswer(id), catalog, run, client);
      } catch (failure) {
        // The projection and answer are committed by separate bounded writes.
        // Treat a momentary answer miss as finalizing, never as a user error.
        if (!isNotFound(failure)) throw failure;
        if (options.currentAnswer) return await servedDebateBundle(options.currentAnswer, catalog, run, client);
      }
    }
    if (options.currentAnswer) return await servedDebateBundle(options.currentAnswer, catalog, run, client);
    const questionLanguage = run.argument_language ?? null;
    if (run.state === "FAILED") {
      return { kind: "failed", answer: null, detail: debateDetailFromRunProjection(run, catalog, options.locale), run, questionLanguage };
    }
    return { kind: "loading", answer: null, detail: debateDetailFromRunProjection(run, catalog, options.locale), run, questionLanguage };
  }
  return await servedDebateBundle(await client.readAnswer(id), catalog, null, client);
}

export async function getDebate(
  id: string,
  client: ContractClient = contractClient,
  catalog: MessageCatalog = composeEnglish
): Promise<DebateDetail> {
  const bundle = await getDebateBundle(id, requireToken(), client, { catalog });
  return bundle.detail;
}

/**
 * DR-115 typed absence: V3 has no per-node scoring resource. The V2 scoring
 * surfaces receive their own "unavailable" state with an honest reason —
 * never a fabricated score payload, never a masked network call.
 */
export function getDebateScoring(
  id: string,
  catalog: MessageCatalog = composeEnglish
): Promise<DebateScoringResponse> {
  return Promise.resolve(scoringUnavailable(id, catalog));
}

export function getDebateAdaptiveDepthDryRun(
  id: string,
  catalog: MessageCatalog = composeEnglish
): Promise<DebateAdaptiveDepthDryRunResponse> {
  return Promise.resolve(adaptiveDepthUnavailable(id, catalog));
}

export function approveDebateAdaptiveDepthExpansion(
  _id: string,
  _payload: DebateAdaptiveDepthApprovalRequest,
  _token: string
): Promise<DebateAdaptiveDepthApprovalResponse> {
  return Promise.reject(new Error("V3_HAS_NO_ADAPTIVE_DEPTH_APPROVALS: V3 exposes no adaptive-depth approval resource."));
}

export function submitScoringFeedback(
  _debateId: string,
  _nodeId: string,
  _vote: ScoringFeedbackVote,
  _token: string
): Promise<ScoringFeedbackResponse> {
  return Promise.reject(new Error("V3_HAS_NO_SCORING_FEEDBACK: V3 exposes no scoring-feedback resource."));
}

export function regenerateNode(_nodeId: string, _token: string, _modelId?: string): Promise<{ job_id: string }> {
  return Promise.reject(new Error("V3_HAS_NO_NODE_REGENERATION: V3 exposes no node-regeneration resource."));
}

export function nodeGenerations(_nodeId: string, _token: string): Promise<Generation[]> {
  return Promise.reject(new Error("V3_HAS_NO_GENERATION_HISTORY: V3 exposes no generation-history resource."));
}

export async function backendStatus(
  token?: string | null,
  client: ContractClient = contractClient
): Promise<WorkerStatus[]> {
  requireToken(token);
  const deployment = await client.readDeployment();
  return workersFromDeployment(deployment);
}

export async function getSettingsView(
  token: string,
  client: ContractClient = contractClient
): Promise<SettingsView> {
  requireToken(token);
  return settingsViewFromDeployment(await client.readDeployment());
}

export interface EvaluatorDevMenuView {
  readonly catalog: {
    readonly state: "AVAILABLE" | "UNAVAILABLE";
    readonly probeId: string | null;
    readonly failureCode: string | null;
    readonly models: readonly { readonly modelId: string }[];
  };
  readonly selectedConsumer: {
    readonly consumerSelectionId: string;
    readonly modelId: string;
    readonly selectedAt: string;
  } | null;
  readonly dispatchBinding: {
    readonly state: "UNBOUND";
    readonly reason: "ROW_ABSENT" | "ROW_INVALID" | "EXPLICIT_UNBOUND";
    readonly registerVersion: number;
    readonly sourceRef: string | null;
  };
  readonly harvestedRows: number;
  readonly domains: readonly {
    readonly domainId: string;
    readonly canonicalName: string;
    readonly origin: "STARTER" | "GROWN";
    readonly provenanceRef: string;
    readonly admittedAt: string;
  }[];
  readonly profiles: readonly {
    readonly provider: string;
    readonly modelId: string;
    readonly modelVersion: string;
    readonly domainId: string | null;
    readonly domainName: string | null;
    readonly step: "AUTHORING" | "JUDGING" | "REVIEWING";
    readonly metric: string;
    readonly value: number | null;
    readonly n: number;
    readonly intervalLower: number | null;
    readonly intervalUpper: number | null;
    readonly derivationVersion: number;
    readonly rank: number | null;
  }[];
  readonly parkedRuns: readonly {
    readonly runId: string;
    readonly consecutiveFailures: number;
    readonly receipts: readonly {
      readonly state: "FAILED";
      readonly reason: string;
      readonly attemptId: string;
      readonly atSequence: number;
    }[];
  }[];
}

/** Reads only non-HttpOnly CSRF cookies; duplicates or malformed members grant no header. */
export function readBrowserCsrfCookie(
  name: "__Host-debateai-csrf" | "__Host-debateai-staff-csrf" | "__Host-debateai-password-reset-csrf" | "__Host-debateai-mfa-recovery-csrf"
): string | null {
  if (typeof document === "undefined") return null;
  const values = document.cookie.split(";").flatMap((member) => {
    const index = member.indexOf("=");
    if (index < 1 || member.slice(0, index).trim() !== name) return [];
    return [member.slice(index + 1).trim()];
  });
  return values.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(values[0]!) ? values[0]! : null;
}

async function evaluatorDevMenuRequest<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const csrfToken = readBrowserCsrfCookie("__Host-debateai-csrf");
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      ...(csrfToken === null ? {} : { "x-csrf-token": csrfToken }),
      ...init?.headers
    }
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: unknown; message?: unknown } | null;
    const code = typeof body?.error === "string" ? body.error : "EVALUATOR_DEV_MENU_REQUEST_FAILED";
    const message = typeof body?.message === "string" ? body.message : `Evaluator dev menu request failed (${response.status})`;
    throw new Error(`${code}: ${message}`);
  }
  return await response.json() as T;
}

export function getEvaluatorDevMenu(token: string): Promise<EvaluatorDevMenuView> {
  return evaluatorDevMenuRequest("/v1/dev/evaluator", token);
}

export async function selectEvaluatorConsumerModel(token: string, modelId: string): Promise<void> {
  await evaluatorDevMenuRequest("/v1/dev/evaluator/consumer-selection", token, {
    method: "POST",
    body: JSON.stringify({ model_id: modelId })
  });
}

export function saveSettings(): Promise<never> {
  return Promise.reject(new Error("V3_HAS_NO_SETTINGS_WRITE: deployment configuration is register-governed, not UI-writable."));
}

type AskConfig = Record<string, unknown>;

function requiredString(config: AskConfig, key: string): string {
  const value = config[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`ASK_FIELD_REQUIRED: ${key} must be supplied explicitly; the UI invents no ask values.`);
  }
  return value.trim();
}

function requiredInteger(config: AskConfig, key: string, minimum: number): number {
  const value = config[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum) {
    throw new Error(`ASK_FIELD_REQUIRED: ${key} must be an explicit whole number; the UI invents no ask values.`);
  }
  return value;
}

function optionalLines(config: AskConfig, key: string): string[] {
  const value = config[key];
  if (value === undefined || value === null) return [];
  if (Array.isArray(value) && value.every((line): line is string => typeof line === "string")) {
    return value.filter((line) => line.trim().length > 0);
  }
  throw new Error(`ASK_FIELD_REQUIRED: ${key} must be a list of lines when supplied.`);
}

const RISK_TIERS = new Set(["casual", "standard", "high-stakes"]);
const BUDGET_TIERS = new Set(["low", "medium", "high"]);
const PLAN_TIERS_SET: ReadonlySet<string> = new Set(PLAN_TIERS);

/**
 * Side-by-side spec §13 (Task S12): the settings version the page's room read named, sent back so the API can ask the
 * person to choose again if the version changed under the page. Absent sends nothing (an older page's ask).
 */
function optionalSettingsVersion(config: AskConfig): AskRequest["settings_version"] {
  const value = config.settings_version;
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  throw new Error("ASK_FIELD_REQUIRED: settings_version must be a positive whole number when supplied.");
}

/** A21: optional — absent means the deployment's default strength; anything else must be a known strength. */
function optionalModelStrength(config: AskConfig): AskRequest["model_strength"] {
  const value = config.model_strength;
  if (value === undefined || value === null) return undefined;
  if (isModelStrength(value)) return value;
  throw new Error("ASK_FIELD_REQUIRED: model_strength must be ECONOMY, BALANCED or BEST when supplied.");
}

/**
 * Debate shape P2c (spec 2026-10-12 §3.2): depth mode, scrutiny and answer length (and V4's reading level) ride beside
 * the depth in `depth_params`, each only when the page chose it. A missing one means the API's
 * default, so older callers keep working. The contract's own field schema decides what is
 * valid, so the page never restates the choices.
 */
function optionalDepthChoice<K extends "depthMode" | "scrutiny" | "answerLength" | "readingLevel">(
  config: AskConfig,
  configKey: "depth_mode" | "scrutiny" | "answer_length" | "reading_level",
  key: K
): Partial<Pick<DepthParams, K>> {
  const value = config[configKey];
  if (value === undefined || value === null) return {};
  const parsed = DepthParamsSchema.shape[key].safeParse(value);
  if (!parsed.success || parsed.data === undefined) {
    throw new Error(`ASK_FIELD_REQUIRED: ${configKey} must be one of the offered choices when supplied.`);
  }
  return { [key]: parsed.data } as Partial<Pick<DepthParams, K>>;
}

/**
 * Question language (spec 2026-10-13): the server found a real mix and offers a one-language version
 * (`QuestionLanguageChoiceNeededError`), or refuses a stale answer to an offer with a 409
 * (`isQuestionLanguageCheckStale`). Both live in `./v3/requestFailure.ts` so a page can read them
 * without this module; they are re-exported here as the ask's own outcomes.
 */
export { isQuestionLanguageCheckStale, QuestionLanguageChoiceNeededError } from "./v3/requestFailure.js";
/** Side-by-side spec §13 (Task S12): the ask's 409 "the settings changed under the page" (`./v3/requestFailure.ts`). */
export { isAskSettingsChanged } from "./v3/requestFailure.js";

/**
 * Builds the V3 ask strictly from user-supplied fields (S14 precedent: every
 * contract value is explicit input — no hidden defaults, no invented
 * numbers). Missing or malformed fields fail loudly before any network call.
 */
export async function createDebate(
  topic: string,
  config: AskConfig,
  token: string,
  client: ContractClient = contractClient,
  /**
   * Question language (spec 2026-10-13): the page's language, and the person's answer to an offer
   * when there is one. Absent, the ask is today's ask, sent by today's call.
   */
  language?: Readonly<{ siteLanguage: SiteLanguage; choice?: QuestionLanguageChoice }>,
  /** Plan 2026-10-30 W3-4: a dig names the debate it digs, its places, mode and picks (AskParentSchema). */
  parent?: AskParent,
  /** Decision 5 of 31 Oct: the debate's place, time and purpose lines, structured, whatever the page's language. */
  purposeLines?: PurposeLines,
  /** Decision 13: a dig on someone's public debate instead of `parent`, and that this Free ask showed the notice. */
  publicLane?: Readonly<{ publicParent?: PublicDigParent; freePublicNotice?: true }>,
  /**
   * V4 start step, Task 68 (read-d2, choose-d2): Start's hand-over: the check of Next, the chosen paths and the carry-on box,
   * each only when present (none: today's ask, byte for byte). Each is parsed by its contract schema first, so a lane that
   * does not parse is refused before anything is sent.
   */
  startLane?: Readonly<{ startCheck?: StartCheck; startPaths?: StartPaths; carryOnToReport?: true; savedQuestionId?: string }>
): Promise<{ id: string; public_dig_not_joined?: boolean }> {
  const riskTier = requiredString(config, "risk_tier");
  if (!RISK_TIERS.has(riskTier)) throw new Error("ASK_FIELD_REQUIRED: risk_tier must be casual, standard, or high-stakes.");
  const planTier = requiredString(config, "plan_tier");
  if (!PLAN_TIERS_SET.has(planTier)) throw new Error("ASK_FIELD_REQUIRED: plan_tier must be free or premium.");
  const tierSource = requiredString(config, "tier_source");
  if (tierSource !== "ASKER" && tierSource !== "MACHINE_DEFAULT") {
    throw new Error("ASK_FIELD_REQUIRED: tier_source must identify an asker choice or machine default.");
  }
  const tierProvenanceRef = requiredString(config, "tier_provenance_ref");
  const budgetTier = requiredString(config, "composition_budget_tier");
  if (!BUDGET_TIERS.has(budgetTier)) throw new Error("ASK_FIELD_REQUIRED: composition_budget_tier must be low, medium, or high.");
  const asOf = new Date(requiredString(config, "as_of"));
  if (Number.isNaN(asOf.valueOf())) throw new Error("ASK_FIELD_REQUIRED: as_of must be an explicit date and time.");
  const modelStrength = optionalModelStrength(config);
  const settingsVersion = optionalSettingsVersion(config);
  const ask: AskRequest = {
    question_line: topic,
    plan_tier: planTier as AskRequest["plan_tier"],
    risk_tier: riskTier as AskRequest["risk_tier"],
    tier_source: tierSource,
    tier_provenance_ref: tierProvenanceRef,
    composition_budget_tier: budgetTier as AskRequest["composition_budget_tier"],
    depth_params: {
      depth: requiredInteger(config, "depth", 0),
      ...optionalDepthChoice(config, "depth_mode", "depthMode"),
      ...optionalDepthChoice(config, "scrutiny", "scrutiny"),
      ...optionalDepthChoice(config, "answer_length", "answerLength"),
      // V4 reading level (owner N6, 2026-10-29): the reader the final writers write for, beside the answer length.
      ...optionalDepthChoice(config, "reading_level", "readingLevel")
    },
    decision_scope: requiredString(config, "decision_scope"),
    as_of: asOf.toISOString(),
    steering_presets: optionalLines(config, "steering_presets"),
    steering_annotations: optionalLines(config, "steering_annotations"),
    ...(modelStrength === undefined ? {} : { model_strength: modelStrength }),
    ...(language === undefined ? {} : { site_language: language.siteLanguage }),
    ...(language?.choice === undefined ? {} : { question_language_choice: language.choice }),
    ...(purposeLines === undefined ? {} : { purpose_lines: purposeLines }),
    ...(settingsVersion === undefined ? {} : { settings_version: settingsVersion }),
    ...(parent === undefined ? {} : { parent: AskParentSchema.parse(parent) }),
    ...(publicLane?.publicParent === undefined ? {} : { public_parent: PublicDigParentSchema.parse(publicLane.publicParent) }),
    ...(publicLane?.freePublicNotice === true ? { free_public_notice: true as const } : {}),
    ...(startLane?.startCheck === undefined ? {} : { start_check: StartCheckSchema.parse(startLane.startCheck) }),
    ...(startLane?.startPaths === undefined ? {} : { start_paths: StartPathsSchema.parse(startLane.startPaths) }),
    ...(startLane?.carryOnToReport === undefined ? {} : { carry_on_to_report: AskRequestSchema.shape.carry_on_to_report.parse(startLane.carryOnToReport) }),
    // V4 start step, Task 76f (saved-questions spec §3.7): the question not started yet this ask starts from, last (absent: today's bytes).
    ...(startLane?.savedQuestionId === undefined ? {} : { saved_question_id: SavedQuestionIdSchema.parse(startLane.savedQuestionId) })
  };
  requireToken(token);
  if (language === undefined) {                                   // today's call, unchanged
    const accepted = await client.submitAsk(ask);
    return { id: accepted.run_ref, ...(accepted.public_dig_not_joined === true ? { public_dig_not_joined: true } : {}) };
  }
  const outcome = await client.submitAskOrLanguageChoice(ask);
  if (outcome.kind === "LANGUAGE_CHOICE_NEEDED") throw new QuestionLanguageChoiceNeededError(outcome.offer);
  return { id: outcome.accepted.run_ref, ...(outcome.accepted.public_dig_not_joined === true ? { public_dig_not_joined: true } : {}) };
}
