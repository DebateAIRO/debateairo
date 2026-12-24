import {
  ContractHttpError,
  createContractClient,
  type Answer,
  type AnswerFloor,
  type AnswerIndex,
  type ArgumentLanguage,
  type ContractClient,
  type DebateMapView,
  type RunProjection
} from "@debateai/contract";
import { installedUiApiProof, normalizeClientIp, TRUSTED_CLIENT_IP_HEADER, UI_API_PROOF_HEADER } from "../trusted-client-ip.mjs";
import type { DebateDetail, DebateSummary } from "./types.js";
import { debateDetailFromAnswer, debateSummariesFromIndex } from "./v3/adapter.js";
import { readAnswerFloor } from "./v3/floorAnswer.js";
import { readAnswerMapView } from "./v3/mapView.js";
import { HOME_INDEX_ROWS } from "./v4/homeList.js";
import { fetchWithKnownMarks } from "./v4/knownMarks.js";
import composeEnglish from "../messages/en/compose.json" with { type: "json" };
import type { MessageCatalog } from "./i18n/translate.js";

/**
 * UI-01 (DR-145): V2's SSR data access, swapped onto V3's typed contract
 * client. The upstream base is server-only (DIALECTICAL_API_BASE — ACC-01
 * rev-3 pattern) and required loudly: no silent default upstream. Every read
 * is asker-scoped by the opaque server session the pages read from the HttpOnly cookie
 * (S05); with no token the pages render their own pending/auth states and
 * never fetch.
 */

export const USER_TOKEN_COOKIE = "__Host-debateai-session";
const SESSION_COOKIE_GRAMMAR = /^[A-Za-z0-9_-]{43}$/;

/**
 * L3-F5: the only cookie value that is a session is the exact 43-character
 * grammar the API mints and the /api proxy enforces. Next decodes cookie
 * values before handing them over, so anything else — a smuggled second
 * pair, a control character, a truncated value — is treated as signed out
 * and never interpolated into an upstream Cookie header.
 */
export function sessionCookieValue(value: unknown): string | null {
  return typeof value === "string" && SESSION_COOKIE_GRAMMAR.test(value) ? value : null;
}

/** The session from Next's cookie store, or null when absent or malformed. */
export function readSessionCookie(
  store: Readonly<{ get(name: string): Readonly<{ value: string }> | undefined }>
): string | null {
  return sessionCookieValue(store.get(USER_TOKEN_COOKIE)?.value);
}

/**
 * DL3-F1: server-rendered reads reach the API from the SSR hop, so without this every
 * visitor was `127.0.0.1` to the API and B10's per-source public-read budget collapsed
 * into one bucket shared by everyone. server.mjs strips every inbound forwarded header
 * and re-stamps the visitor's address; the same rule as the /api proxy applies here: the
 * stamp is vouched for only behind server.mjs (L3-F6), and only as one exact address.
 * NV-03: the API honours that address only with the UI-to-API proof, so
 * createServerContractClient sends the proof server.mjs installed beside it.
 */
export function readTrustedClientIp(
  store: Readonly<{ get(name: string): string | null }>
): string | undefined {
  if (process.env.DIALECTICAL_UI_EDGE !== "server.mjs") return undefined;
  return normalizeClientIp(store.get(TRUSTED_CLIENT_IP_HEADER)) ?? undefined;
}

export function createServerContractClient(
  fetchImplementation: typeof fetch = fetch,
  sessionCookie?: string,
  userAgent?: string,
  clientIp?: string
): ContractClient {
  const baseUrl = process.env.DIALECTICAL_API_BASE?.trim();
  if (baseUrl === undefined || baseUrl.length === 0) {
    throw new Error("DIALECTICAL_API_BASE_REQUIRED");
  }
  const session = sessionCookieValue(sessionCookie);
  // NV-03: the proof travels with the forwarded address, added here so the shared contract client never handles it.
  const proof = clientIp === undefined ? null : installedUiApiProof();
  const upstreamFetch: typeof fetch = proof === null ? fetchImplementation : (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set(UI_API_PROOF_HEADER, proof);
    return fetchImplementation(input, { ...init, headers });
  };
  return createContractClient(baseUrl, fetchWithKnownMarks(upstreamFetch), {
    mode: "cookie",
    ...(session === null ? {} : {
      cookieHeader: `${USER_TOKEN_COOKIE}=${session}`
    }),
    ...(userAgent === undefined ? {} : { userAgent }),
    ...(clientIp === undefined ? {} : { forwardedFor: clientIp })
  });
}

/**
 * The page gates' three checks (AuthGate, LegalAcceptGate), answered by the server with the session cookie, so the
 * browser does not ask them again one after another. The session and the age check are read side by side; the legal
 * status only once the age check is known not to be owed (as the home page reads them). Null when the server cannot
 * confirm that the session is valid and the age check is not owed: the page's gates then check in the browser. A failed
 * legal read is not "nothing to accept": `legalClear` is then false and the browser reads the status itself.
 */
export async function readSessionChecks(
  client: Pick<ContractClient, "readSession" | "readAgeConfirmation" | "getLegalStatus">,
  locale: string
): Promise<Readonly<{ legalClear: boolean }> | null> {
  const [session, age] = await Promise.all([settled(() => client.readSession()), settled(() => client.readAgeConfirmation())]);
  if (!session.ok || !age.ok || age.value.status === "required") return null;
  const legal = await settled(() => client.getLegalStatus(locale));
  return Object.freeze({ legalClear: legal.ok && legal.value.must_accept.length === 0 });
}

/** One read's outcome, never a throw: a failed read on the server must never fail the page. */
export async function settled<T>(read: () => Promise<T>): Promise<Readonly<{ ok: true; value: T }> | Readonly<{ ok: false }>> {
  try {
    return { ok: true, value: await read() };
  } catch {
    return { ok: false };
  }
}

/**
 * The home page's declared page size. This is a UI request parameter (how
 * many index rows one screen asks for), not a served data value; the page
 * renders "shown of total" honestly so truncation is never silent.
 */
export const HOME_PAGE_SIZE = HOME_INDEX_ROWS;

export type DebateListPage = {
  summaries: DebateSummary[];
  shown: number;
  total: number;
  /** The answer list's page as read, which the home page lays out as "My questions" does (lib/v4/homeList.ts); absent: rows as they are. */
  index?: AnswerIndex;
};

export async function listDebatesPageServer(
  token: string,
  client?: ContractClient,
  userAgent?: string,
  clientIp?: string,
  /** How many rows to ask for: the whole first page, or fewer where the list itself is not shown. */
  pageSize: number = HOME_PAGE_SIZE,
  /** Where the page starts: 0 for the first page; further on only to read past a page of private-copy digs (lib/v4/homeList.ts). */
  offset = 0
): Promise<DebateListPage> {
  const resolvedClient = client ?? createServerContractClient(fetch, token, userAgent, clientIp);
  // DL3-F2: exactly one upstream call for the whole page. This used to read the
  // index and then fetch every listed answer in full, sequentially — up to 50
  // decrypting projection reads per `GET /`, on routes with no per-user
  // admission budget and with no timeout on the SSR hop — to colour a model
  // dot. The index row carries its own lineage now (AnswerSummarySchema.models).
  const index = await resolvedClient.readAnswerIndex(pageSize, offset);
  return {
    summaries: await withWaitingStarts(debateSummariesFromIndex(index), resolvedClient),
    shown: index.items.length,
    total: index.total,
    index
  };
}

/**
 * Budget spec §2.11: a WAITING row shows sentence C with its expected start.
 * The index row cannot carry that time: the index projection lives in the
 * fingerprinted packages/serve/src/index.ts (R1 A13), which Parts 1-2 do not
 * touch. So each WAITING row's own run read supplies it. The count is bounded
 * by `waiting_line_per_person` (1 by the owner's value, 10 at most) and the
 * few that may wait for AIs, which have no start time to show, and no
 * ANSWER is read (DL3-F2). A failed read keeps the row, with no time.
 */
async function withWaitingStarts(summaries: DebateSummary[], client: ContractClient): Promise<DebateSummary[]> {
  return Promise.all(summaries.map(async (summary) => {
    if (summary.status !== "waiting") return summary;
    try {
      const run = await client.readRun(summary.id);
      return {
        ...summary,
        waits_until: run.state === "WAITING" && run.waits_for_ais === undefined ? run.waits_until ?? null : null,
        waits_for: run.state === "WAITING" ? run.waits_for ?? null : null
      };
    } catch {
      return { ...summary, waits_until: null, waits_for: null };
    }
  }));
}

export type GetDebateServerResult =
  | { ok: true; debate: DebateDetail; answer: Answer; questionLanguage: ArgumentLanguage | null; floor: AnswerFloor | null; mapView: DebateMapView | null }
  | { ok: false; kind: "loading"; run: RunProjection }
  | { ok: false; kind: "failed"; run: RunProjection; reason: string }
  | { ok: false; kind: "not_found" }
  | { ok: false; kind: "pending"; message: string; status?: number };

/**
 * SSR read of a debate by answer id or run ref. An absent served answer is
 * resolved against the typed, asker-owned run projection: live runs load,
 * failed runs fail loudly, and only an absent run becomes an honest 404.
 * Transport failures remain retryable pending states.
 */
export async function getDebateServer(
  id: string,
  token: string,
  client?: ContractClient,
  userAgent?: string,
  clientIp?: string,
  catalog: MessageCatalog = composeEnglish
): Promise<GetDebateServerResult> {
  const resolvedClient = client ?? createServerContractClient(fetch, token, userAgent, clientIp);
  let answer: Answer;
  try {
    try {
      answer = await resolvedClient.readAnswer(id);
    } catch (failure) {
      if (!(failure instanceof ContractHttpError) || failure.code !== "NOT_FOUND") throw failure;
      answer = await resolvedClient.readRunAnswer(id);
    }
  } catch (failure) {
    if (!(failure instanceof ContractHttpError) || failure.code !== "NOT_FOUND") {
      if (failure instanceof ContractHttpError) {
        return { ok: false, kind: "pending", message: failure.code, status: failure.status };
      }
      return { ok: false, kind: "pending", message: failure instanceof Error ? failure.message : "Unable to load debate" };
    }
    try {
      const run = await resolvedClient.readRun(id);
      if (run.state === "FAILED") {
        return { ok: false, kind: "failed", run, reason: run.terminal_reason! };
      }
      return { ok: false, kind: "loading", run };
    } catch (runFailure) {
      if (runFailure instanceof ContractHttpError && runFailure.code === "NOT_FOUND") {
        return { ok: false, kind: "not_found" };
      }
      if (runFailure instanceof ContractHttpError) {
        return { ok: false, kind: "pending", message: runFailure.code, status: runFailure.status };
      }
      return { ok: false, kind: "pending", message: runFailure instanceof Error ? runFailure.message : "Unable to load run" };
    }
  }
  // The question's language, a components-only answer's floor (spec 2026-09-26 §14.4.4) and
  // the map view (debate shape P2c) are read side by side: all need only the answer. None of
  // them can fail the page.
  const [questionLanguage, floorRead, mapViewRead] = await Promise.all([
    readQuestionLanguage(resolvedClient, answer.run_ref),
    readAnswerFloor(resolvedClient, answer),
    readAnswerMapView(resolvedClient, answer)
  ]);
  return {
    ok: true,
    debate: debateDetailFromAnswer(answer, catalog),
    answer,
    questionLanguage,
    floor: floorRead.floor,
    mapView: mapViewRead.mapView
  };
}

/**
 * The question's language for a served answer (spec 2026-09-26 §14.3), from the
 * run read: the answer projection does not carry it, and the verdict story's
 * row is null until the story is written. One bounded read; any failure means
 * no language, never a failed page (the page then keeps the interface locale).
 */
async function readQuestionLanguage(client: ContractClient, runRef: string): Promise<ArgumentLanguage | null> {
  try {
    return (await client.readRun(runRef)).argument_language ?? null;
  } catch {
    return null;
  }
}

/**
 * The question's language tag a debate page's server read learned: from the
 * run read of a served answer, or from the run a loading or failed debate
 * already read. Null when there was none to read.
 */
export function questionLanguageTagOf(result: GetDebateServerResult): string | null {
  if (result.ok) return result.questionLanguage?.tag ?? null;
  if (result.kind === "loading" || result.kind === "failed") return result.run.argument_language?.tag ?? null;
  return null;
}
